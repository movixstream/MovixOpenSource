// Fabrique les images du thème Noël (src/assets/christmas/*.webp).
//
// Les dessins sont du code canvas (scripts/christmas/*.js). Ce script ouvre
// scripts/christmas/generate.html dans un navigateur Chromium sans fenêtre,
// lui fait peindre chaque image et écrit le WebP rendu.
//
//   node scripts/generate-christmas-assets.mjs            toutes les images
//   node scripts/generate-christmas-assets.mjs bow sleigh  seulement celles dont le nom commence ainsi
//
// Il écrit aussi src/components/christmas/christmasLayout.ts : la place de
// chaque sapin proche dans son rideau (window.christmasLayout de assets.js).
//
// Navigateur : variable BROWSER, sinon Edge ou Chrome aux emplacements habituels.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', 'src', 'assets', 'christmas');
const layoutFile = join(here, '..', 'src', 'components', 'christmas', 'christmasLayout.ts');

/** Module TypeScript qui importe chaque sapin proche et dit où le poser. */
const layoutModule = ({ firs }) => {
  const id = (name) => name.replace(/-(\w)/g, (_, c) => c.toUpperCase());
  const all = [...firs.left, ...firs.right];
  const entry = (f) => `    { src: ${id(f.name)}, x: ${f.x}, y: ${f.y}, w: ${f.w}, h: ${f.h}, ox: ${f.ox} },`;
  return [
    '// Généré par scripts/generate-christmas-assets.mjs : ne pas modifier à la main.',
    ...all.map((f) => `import ${id(f.name)} from '@/assets/christmas/${f.name}.webp';`),
    '',
    '/** Sapin proche : image recadrée, sa place dans le rideau (px du dessin) et l’abscisse de son tronc. */',
    'export type ChristmasFir = { src: string; x: number; y: number; w: number; h: number; ox: number };',
    '',
    `export const FIRS_BOX = { w: ${firs.w}, h: ${firs.h} } as const;`,
    '',
    '/** Du plus petit (derrière) au plus grand (devant). */',
    "export const NEAR_FIRS: Record<'left' | 'right', readonly ChristmasFir[]> = {",
    '  left: [',
    ...firs.left.map(entry),
    '  ],',
    '  right: [',
    ...firs.right.map(entry),
    '  ],',
    '};',
    '',
  ].join('\n');
};
const only = process.argv.slice(2);

const browser = [
  process.env.BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find((path) => path && existsSync(path));
if (!browser) {
  console.error('Aucun navigateur Chromium trouvé : indiquer son chemin dans BROWSER.');
  process.exit(1);
}

const profile = mkdtempSync(join(tmpdir(), 'movix-christmas-'));
const child = spawn(browser, [
  '--headless=new', '--mute-audio', '--disable-gpu', '--no-first-run',
  '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const stop = (code) => {
  clearTimeout(watchdog);
  try { child.kill(); } catch { /* déjà arrêté */ }
  setTimeout(() => {
    try { rmSync(profile, { recursive: true, force: true }); } catch { /* profil encore tenu */ }
    process.exit(code);
  }, 300);
};
const watchdog = setTimeout(() => {
  console.error('Délai dépassé.');
  stop(1);
}, 120_000);

try {
  const portFile = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
  const port = readFileSync(portFile, 'utf8').split('\n')[0].trim();
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    target = list.find((entry) => entry.type === 'page');
    if (!target) await sleep(100);
  }
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  let nextId = 0;
  const pending = new Map();
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    }
  };
  const send = (method, params = {}) => new Promise((resolve) => {
    const id = ++nextId;
    pending.set(id, resolve);
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const { result } = await send('Runtime.evaluate', { expression, returnByValue: true });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    }
    return result.result.value;
  };

  await send('Page.enable');
  // Les ombres des dessins suivent la densité de l'écran : même densité que le rendu (1,5).
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1.5, mobile: false });
  await send('Page.navigate', { url: pathToFileURL(join(here, 'christmas', 'generate.html')).href });
  let count;
  for (let i = 0; i < 100 && !count; i++) {
    await sleep(100);
    count = await evaluate('window.assetCount').catch(() => undefined);
  }
  if (!count) throw new Error('La page des dessins ne s’est pas chargée.');

  mkdirSync(outDir, { recursive: true });
  let total = 0;
  for (let i = 0; i < count; i++) {
    const name = await evaluate(`ASSETS[${i}].name`);
    if (only.length > 0 && !only.some((prefix) => name.startsWith(prefix))) continue;
    const { data } = await evaluate(`window.renderAsset(${i})`);
    const bytes = Buffer.from(data.split(',')[1], 'base64');
    writeFileSync(join(outDir, `${name}.webp`), bytes);
    total += bytes.length;
    console.log(`${name}.webp`.padEnd(28), `${(bytes.length / 1024).toFixed(1)} Ko`);
  }
  console.log('Total'.padEnd(28), `${(total / 1024).toFixed(1)} Ko`);
  const layout = await evaluate('JSON.stringify(window.christmasLayout || null)');
  if (layout) {
    writeFileSync(layoutFile, layoutModule(JSON.parse(layout)));
    console.log('christmasLayout.ts écrit.');
  }
  stop(0);
} catch (error) {
  console.error(error);
  stop(1);
}
