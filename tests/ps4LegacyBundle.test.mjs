// Bloc PS4 d'index.html : sur cette console seulement, le bundle moderne est
// bloqué et le bundle legacy prend le relais (GlitchTip « Importing binding
// name 't' is not found », toujours sur PS4). Ce test vérifie la logique avec
// un DOM simulé ; le blocage réel par l'analyseur a été contrôlé dans Edge
// headless avec l'agent utilisateur de la PS4.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const block = html.match(/<script>\s*(\/\/ PlayStation 4[\s\S]*?)<\/script>/)?.[1];
const PS4_UA = 'Mozilla/5.0 (PlayStation; PlayStation 4/14.02) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';

function runBlock(userAgent) {
  assert.ok(block, 'bloc PS4 présent dans index.html');
  const observers = [];
  class FakeObserver {
    constructor(callback) { this.callback = callback; this.connected = false; observers.push(this); }
    observe() { this.connected = true; }
    disconnect() { this.connected = false; }
  }
  const listeners = {};
  const appended = [];
  const imported = [];
  const elements = {
    'vite-legacy-polyfill': { src: 'https://movix.test/assets/polyfills-legacy-AAAAAAAA.js' },
    'vite-legacy-entry': { getAttribute: () => '/assets/index-legacy-BBBBBBBB.js' },
  };
  const window = {};
  const document = {
    documentElement: {},
    body: { appendChild: (node) => appended.push(node) },
    addEventListener: (type, listener) => { listeners[type] = listener; },
    getElementById: (id) => elements[id] ?? null,
    createElement: () => ({}),
  };
  const System = { import: (url) => imported.push(url) };
  new Function('window', 'document', 'navigator', 'MutationObserver', 'System', block)(
    window, document, { userAgent }, FakeObserver, System,
  );
  const insert = (...nodes) => observers.forEach((observer) => {
    if (observer.connected) observer.callback([{ addedNodes: nodes }]);
  });
  return { window, listeners, observers, appended, imported, insert };
}

const moduleScript = (src = '') => ({ nodeName: 'SCRIPT', type: 'module', src });

test('hors PS4, rien ne change', () => {
  const page = runBlock('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36');
  assert.equal(page.observers.length, 0);
  assert.equal(page.listeners.DOMContentLoaded, undefined);
});

test('sur PS4, les modules sont bloqués et le bundle legacy démarre', () => {
  const page = runBlock(PS4_UA);
  const entry = moduleScript('https://movix.test/assets/index-CCCCCCCC.js');
  const detection = moduleScript();
  const jsonLd = { nodeName: 'SCRIPT', type: 'application/ld+json', src: '' };
  page.insert(entry, detection, jsonLd);
  assert.equal(entry.type, 'javascript/blocked');
  assert.equal(detection.type, 'javascript/blocked');
  assert.equal(jsonLd.type, 'application/ld+json', 'les autres scripts restent intacts');

  page.listeners.DOMContentLoaded();
  assert.equal(page.observers[0].connected, false);
  assert.equal(page.window.__MOVIX_PS4_LEGACY__, true);
  assert.equal(page.appended.length, 1);
  assert.equal(page.appended[0].src, 'https://movix.test/assets/polyfills-legacy-AAAAAAAA.js');
  page.appended[0].onload();
  assert.deepEqual(page.imported, ['/assets/index-legacy-BBBBBBBB.js']);
});

test("sans entrée moderne bloquée, le bundle legacy n'est jamais chargé en plus", () => {
  const page = runBlock(PS4_UA);
  page.insert(moduleScript());
  page.listeners.DOMContentLoaded();
  assert.equal(page.appended.length, 0);
  assert.equal(page.window.__MOVIX_PS4_LEGACY__, undefined);
});
