// Vérification sans fenêtre du mode données fictives : un Chrome (ou Edge) qui
// se présente comme un iPhone parcourt les pages de navigation et signale les
// exceptions, les images absentes et les routes TMDB que le serveur ne simule
// pas. Les routes non simulées de l'API principale sont listées pour info.
// Sur les pages de lecture, la vidéo de test doit avancer et les contrôles
// répondre au toucher.
//
// Exécution, serveur déjà lancé (npx vite --config tools/mock/vite.config.ts) :
//   node tools/mock/smoke.browser.mjs [http://localhost:3000]
// SMOKE_SHOTS=<dossier> garde une capture par page ; BROWSER=<chemin> si Chrome
// ou Edge n'est pas à sa place habituelle.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TEST_VIDEO } from './mainApi.mjs';

const base = (process.argv[2] ?? 'http://localhost:3000').replace(/\/$/, '');
const shotsDir = process.env.SMOKE_SHOTS || null;
if (shotsDir) mkdirSync(shotsDir, { recursive: true });

const PAGES = ['/', '/movies', '/tv-shows', '/movie/1001', '/tv/2001', '/search?q=riviere'];
const PLAYER_PAGES = ['/watch/movie/1001', '/watch/tv/2001/s/1/e/1'];
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';

const browserPath = [
  process.env.BROWSER,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/microsoft-edge',
].find((candidate) => candidate && existsSync(candidate));
if (!browserPath) {
  console.error('Chrome ou Edge introuvable : donner son chemin dans la variable BROWSER.');
  process.exit(2);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const work = mkdtempSync(path.join(os.tmpdir(), 'movix-mock-smoke-'));
const profile = path.join(work, 'profile');
const browser = spawn(browserPath, [
  '--headless=new', '--mute-audio', '--no-first-run', '--no-default-browser-check',
  `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank',
], { stdio: 'ignore' });

let socket = null;
const cleanUp = () => {
  try { socket?.close(); } catch { /* déjà fermé */ }
  browser.kill();
  setTimeout(() => {
    try { rmSync(work, { recursive: true, force: true }); } catch { /* nettoyé au prochain démarrage */ }
  }, 500);
};

async function connect() {
  let target = null;
  for (let attempt = 0; attempt < 100 && !target; attempt++) {
    await sleep(150);
    try {
      const port = readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0].trim();
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find((entry) => entry.type === 'page') ?? null;
    } catch { /* le navigateur démarre */ }
  }
  if (!target) throw new Error('le navigateur ne répond pas sur son port de débogage');
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error('connexion DevTools refusée'));
  });
}

const events = { exceptions: [], tmdbErrors: [], apiGaps: [] };
const pending = new Map();
let nextId = 0;

function listen() {
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    const params = message.params;
    if (message.method === 'Runtime.exceptionThrown') {
      events.exceptions.push(params.exceptionDetails?.exception?.description?.split('\n')[0] ?? params.exceptionDetails?.text);
    } else if (message.method === 'Network.responseReceived') {
      const { url, status, headers } = params.response;
      const unknownRoute = Object.keys(headers).some((name) => name.toLowerCase() === 'x-mock-unknown-route');
      const route = new URL(url).pathname;
      if (unknownRoute && route.startsWith('/__mock/tmdb/')) events.tmdbErrors.push(route);
      else if (unknownRoute) events.apiGaps.push(route);
      else if (route.startsWith('/__mock/tmdb/') && status >= 500) events.tmdbErrors.push(`${status} ${route}`);
    }
    const waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id);
    if (message.error) waiter.reject(new Error(message.error.message));
    else waiter.resolve(message.result);
  };
}

const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++nextId;
  pending.set(id, { resolve, reject });
  socket.send(JSON.stringify({ id, method, params }));
});

async function evaluate(expression) {
  const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
}

const COUNT_MOCK_IMAGES = `[...document.images].filter((img) =>
  img.currentSrc.includes('/__mock/img/') && img.complete && img.naturalWidth > 0).length`;

async function waitForImages(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await evaluate(COUNT_MOCK_IMAGES).catch(() => 0) > 0) return true;
    await sleep(250);
  }
  return false;
}

async function screenshot(name) {
  if (!shotsDir) return;
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(path.join(shotsDir, `${name}.png`), Buffer.from(data, 'base64'));
}

const slug = (page) => page.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'accueil';

async function checkPage(page, timeoutMs) {
  for (const list of Object.values(events)) list.length = 0;
  await send('Page.navigate', { url: `${base}${page}` });
  const imagesShown = await waitForImages(timeoutMs);
  await sleep(1500);
  await screenshot(slug(page));
  const problems = [
    ...(imagesShown ? [] : ['aucune image fictive affichée']),
    ...events.exceptions.map((e) => `exception : ${e}`),
    ...[...new Set(events.tmdbErrors)].map((e) => `TMDB non simulé : ${e}`),
  ];
  console.log(`${problems.length ? 'KO' : 'OK'}  ${page}`);
  for (const problem of problems) console.log(`      ${problem}`);
  for (const route of [...new Set(events.apiGaps)]) console.log(`      (API non simulée) ${route}`);
  return problems.length === 0;
}

// Indicatif (issue #20) : ouvrir une fiche depuis le bas de l'accueil, au toucher.
async function scrollThenOpenMovie() {
  await send('Page.navigate', { url: `${base}/` });
  await waitForImages(30_000);
  for (let i = 0; i < 4; i++) {
    await evaluate('window.scrollTo(0, document.documentElement.scrollHeight)');
    await sleep(700);
  }
  // Le lien de film le plus bas de la page, amené au milieu de l'écran.
  const lowest = `[...document.querySelectorAll('a[href^="/movie/"]')]
    .filter((a) => a.getBoundingClientRect().width > 0)
    .sort((a, b) => b.getBoundingClientRect().top - a.getBoundingClientRect().top)[0]`;
  await evaluate(`${lowest}?.scrollIntoView({ block: 'center', behavior: 'instant' })`);
  await sleep(700);
  const before = await evaluate('Math.round(window.scrollY)');
  const point = await evaluate(`(() => {
    const link = ${lowest};
    if (!link) return null;
    const r = link.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), href: link.getAttribute('href') };
  })()`);
  if (!point) {
    console.log('--  #20 : aucun lien de film sur l’accueil');
    return;
  }
  const touch = [{ x: point.x, y: point.y }];
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: touch });
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(1500);
  const after = await evaluate('({ path: location.pathname, y: Math.round(window.scrollY) })');
  await screenshot('20-fiche-ouverte');
  console.log(`--  #20 : accueil défilé à ${before}px, toucher ${point.href} → ${after.path}, scrollY ${after.y}px`);
}

// État du lecteur : la balise <video> qui lit la vidéo de test, la barre de
// contrôles (aria-hidden suit son affichage) et le plein écran.
const PLAYER_STATE = `(() => {
  const video = [...document.querySelectorAll('video')].find((v) => v.currentSrc.endsWith(${JSON.stringify(TEST_VIDEO)}));
  const bar = document.querySelector('.control-bar');
  return video && {
    time: video.currentTime,
    paused: video.paused,
    controls: bar?.getAttribute('aria-hidden') === 'false',
    fullscreen: Boolean(document.fullscreenElement || document.webkitFullscreenElement),
  };
})()`;
const FULLSCREEN_BUTTON = '.control-bar button[aria-label="Plein écran"], .control-bar button[aria-label="Fullscreen"]';

async function waitForPlayer(ready, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let state = null;
  while (Date.now() < deadline) {
    state = await evaluate(PLAYER_STATE).catch(() => null);
    if (state && ready(state)) return state;
    await sleep(250);
  }
  return null;
}

// Un toucher au point `xRatio` de la largeur de l'élément, au milieu en hauteur.
async function tap(selector, xRatio = 0.5) {
  const point = await evaluate(`(() => {
    const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();
    return r && r.width > 0 ? { x: Math.round(r.left + r.width * ${xRatio}), y: Math.round(r.top + r.height / 2) } : null;
  })()`);
  if (!point) return false;
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  return true;
}

async function checkPlayer(page, timeoutMs) {
  for (const list of Object.values(events)) list.length = 0;
  await send('Page.navigate', { url: `${base}${page}` });
  const problems = [];
  const steps = [];
  const step = async (name, act, ready) => {
    const state = await act() && await waitForPlayer(ready, 3000);
    if (state) steps.push(name);
    else problems.push(`${name} : sans effet`);
    return state;
  };
  const playing = (s) => s.time > 0.5 && !s.paused;
  let started = await waitForPlayer(() => true, timeoutMs) && await waitForPlayer(playing, 3000);
  if (!started) {
    // Chrome refuse la lecture auto sans geste (l'iPhone l'accepte pour une
    // vidéo muette) : on touche « Lecture » comme un utilisateur.
    started = await step('lecture au toucher', () => tap('[data-player-primary-control]'), playing);
  }
  if (!started) {
    problems.push('la vidéo de test n’avance pas');
  } else {
    steps.push(`vidéo à ${started.time.toFixed(1)} s`);
    if (!(await evaluate(PLAYER_STATE))?.controls) await tap('video');
    await step('contrôles affichés', async () => true, (s) => s.controls);
    await step('pause', () => tap('[data-player-primary-control]'), (s) => s.paused);
    // Vidéo de 10 s : un toucher à 80 % de la barre l'amène vers 8 s.
    await step('progression', () => tap('.control-bar .progress-bar', 0.8), (s) => s.time > 6);
    // Indicatif : Chrome sans fenêtre refuse toute demande (« not granted »).
    const fullscreen = await tap(FULLSCREEN_BUTTON) && await waitForPlayer((s) => s.fullscreen, 3000);
    steps.push(fullscreen ? 'plein écran' : 'plein écran refusé par le navigateur (indicatif)');
  }
  await screenshot(slug(page));
  problems.push(...events.exceptions.map((e) => `exception : ${e}`));
  problems.push(...[...new Set(events.tmdbErrors)].map((e) => `TMDB non simulé : ${e}`));
  console.log(`${problems.length ? 'KO' : 'OK'}  ${page}`);
  if (steps.length) console.log(`      ${steps.join(', ')}`);
  for (const problem of problems) console.log(`      ${problem}`);
  for (const route of [...new Set(events.apiGaps)]) console.log(`      (API non simulée) ${route}`);
  return problems.length === 0;
}

let allGood = false;
try {
  await connect();
  listen();
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Network.setUserAgentOverride', { userAgent: IPHONE_UA, platform: 'iPhone' });

  const results = [];
  for (const [index, page] of PAGES.entries()) {
    // Le premier chargement compile les modules : il est bien plus long.
    results.push(await checkPage(page, index === 0 ? 90_000 : 30_000));
  }
  await scrollThenOpenMovie();
  for (const page of PLAYER_PAGES) {
    // Le lecteur est un module à part : sa première compilation est longue.
    results.push(await checkPlayer(page, 90_000));
  }
  allGood = results.every(Boolean);
  console.log(allGood ? '\nToutes les pages s’affichent.' : '\nAu moins une page pose problème.');
} catch (error) {
  console.error(error);
} finally {
  cleanUp();
}
process.exitCode = allGood ? 0 : 1;
