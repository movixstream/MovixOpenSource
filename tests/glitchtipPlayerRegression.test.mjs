// Crashs du lecteur remontés par GlitchTip le 2026-12-01.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { sourceEffect, sourceFunction } from './helpers/sourceFunction.mjs';
import { getLocalPlaybackInitPolicy } from '../src/utils/castLocalPlaybackRecovery.ts';
import { isDnsLikeError } from '../src/utils/dnsErrorDetection.ts';

const noop = () => {};
const silentConsole = { log: noop, warn: noop, error: noop };

// HlsReloadLoop : les pages Watch montent HLSPlayer avec `src=''` comme menu
// des sources des lecteurs embed. hls.js y chargeait l'URL de la page.
test('sans source, le lecteur ne crée pas hls.js et ne touche pas la vidéo', () => {
  let created = 0;
  class Hls extends EventEmitter {
    static Events = new Proxy({}, { get: (_, name) => name });
    static DefaultConfig = {};
    static isSupported = () => true;
    constructor() { super(); created += 1; }
    loadSource() {}
    attachMedia() {}
    destroy() {}
  }
  const touched = [];
  const video = new Proxy(new EventTarget(), {
    set(target, key, value) { touched.push(String(key)); target[key] = value; return true; },
  });
  const cleanup = sourceEffect('src/components/HLSPlayer.tsx', 'const clearSourceTimeout', {
    isCasting: false, Hls, hlsRef: { current: null }, videoRef: { current: video },
    nativeAirPlay: false, playbackRestoreRef: { current: null }, autoPlay: true,
    postCastPlaybackSuppressedRef: { current: false }, getLocalPlaybackInitPolicy,
    bufferingTimeoutRef: { current: null }, sourceTimeoutRef: { current: null },
    setTimeout: noop, clearTimeout: noop, setIsLoading: noop, setIsBuffering: noop,
    setInterval: noop, clearInterval: noop, setHasFatalPlaybackError: noop,
    requestHlsFallback: noop, src: '', normalizeUqloadEmbedUrl: url => url,
    kisskhSources: [], isMP4Source: () => false, contentTypeMp4Urls: new Set(),
    createHlsConfig: () => ({}), attachBufferBudget: () => () => {}, createEditListFragmentLoader: loader => loader,
    purstreamSources: [], console: silentConsole,
    window: {}, isDnsLikeError, noteHlsCreation: noop,
  })();
  assert.equal(created, 0, 'aucun hls.js pour une source vide');
  assert.deepEqual(touched, [], 'la vidéo reste intacte');
  assert.equal(cleanup, undefined);
});

// FRONTEND-MU et voisins : Safari 13 n'a pas `MediaError.message`.
test('une erreur vidéo sans message ne plante pas le gestionnaire', async () => {
  const handlers = {};
  const video = {
    error: { code: 3, message: undefined },
    addEventListener: (type, handler) => { handlers[type] = handler; },
    removeEventListener: noop,
  };
  const fallbacks = [];
  sourceEffect('src/components/HLSPlayer.tsx', 'Video error detected', {
    src: 'https://media.test/master.m3u8', videoRef: { current: video },
    activeKisskhSourceRef: { current: null }, requestKisskhMediaFallback: async () => false,
    disableCrossOrigin: false, requestHlsFallback: () => fallbacks.push('fallback'),
    isDnsLikeError, console: silentConsole,
  })();
  await handlers.error({ target: video });
  assert.deepEqual(fallbacks, [], 'une erreur de décodage ne change pas de source ici');
});

// FRONTEND-M5 et N1 : Samsung Internet 2.2 (Tizen) n'a pas `image.decode()`.
test('les planches de miniatures se chargent sans image.decode()', async () => {
  class OldImage {
    set src(value) {
      this.url = value;
      queueMicrotask(() => this.onload());
    }
  }
  const loadImage = sourceFunction('src/services/seekThumbnails/spriteSheet.ts', 'loadImage', { Image: OldImage });
  const image = await loadImage('https://media.test/sprites-0.jpg');
  assert.equal(image.url, 'https://media.test/sprites-0.jpg');
});
