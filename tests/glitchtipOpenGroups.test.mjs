// Groupes GlitchTip encore ouverts le 2026-12-01 : un test par correctif.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sourceEffect, sourceFunction } from './helpers/sourceFunction.mjs';

const noop = () => {};

// FRONTEND-LJ, LR, LT… : WebKit livre parfois l'image du worker en `null`.
test('une miniature reçue sans image ne casse pas la libération du cache', async () => {
  const previousWorker = globalThis.Worker;
  globalThis.Worker = class { postMessage() {} terminate() {} };
  try {
    const { SeekThumbnailer } = await import('../src/services/seekThumbnails/seekThumbnailer.ts');
    const thumbnailer = new SeekThumbnailer(384);
    const pending = thumbnailer.load({ job: { kind: 'mp4', url: 'https://media.test/a.mp4', time: 5 } }, 5);
    thumbnailer.onResponse({ type: 'thumbnail', id: 1, bitmap: null });
    assert.equal(await pending, null, 'pas de miniature');
    assert.equal(thumbnailer.peek(5), null, 'rien en cache');
    assert.equal(thumbnailer.disabled, true, "le lecteur reprend l'ancien aperçu");
    assert.doesNotThrow(() => thumbnailer.dispose());
  } finally {
    globalThis.Worker = previousWorker;
  }
});

// Filtres d'envoi de src/utils/errorTracking.ts.
const lastValue = sourceFunction('src/utils/errorTracking.ts', 'lastValue');
const isNativeFrame = sourceFunction('src/utils/errorTracking.ts', 'isNativeFrame');
const ownBundle = /^https:\/\/movix\.test\/assets\/[^/?#]+-[A-Za-z0-9_-]{8}\.js(?:[?#]|$)/;
const globalError = (type, value, frames) => ({
  exception: { values: [{ type, value, mechanism: { handled: false, type: 'onerror' }, stacktrace: { frames } }] },
});

// FRONTEND-LK, ML, M1 : hls.js lit un SourceBuffer retiré après une erreur du décodeur.
test('la lecture d’un SourceBuffer retiré par hls.js est jetée, pas ailleurs', () => {
  const HLS_CHUNK = sourceFunction('src/utils/errorTracking.ts', 'HLS_CHUNK');
  const isDetached = sourceFunction('src/utils/errorTracking.ts', 'isDetachedSourceBufferRead', {
    lastValue, isNativeFrame, HLS_CHUNK,
  });
  const removed = "Failed to read the 'buffered' property from 'SourceBuffer': This SourceBuffer has been removed from the parent media source.";
  const hlsFrame = { filename: 'https://movix.test/assets/hls-9dINQ3Tg.js', lineno: 1, colno: 5000 };
  const ownFrame = { filename: 'https://movix.test/assets/HLSPlayer-AbCdEf12.js', lineno: 1, colno: 5000 };
  assert.equal(isDetached(globalError('InvalidStateError', removed, [ownFrame, hlsFrame])), true);
  assert.equal(isDetached(globalError('InvalidStateError', 'The object is in an invalid state.', [
    { filename: 'https://movix.test/assets/hls-legacy-DJfmvAoe.js', lineno: 2, colno: 10 },
  ])), true);
  assert.equal(isDetached(globalError('InvalidStateError', removed, [hlsFrame, ownFrame])), false, 'levée par notre code');
  assert.equal(isDetached(globalError('TypeError', removed, [hlsFrame])), false);
  const captured = globalError('InvalidStateError', removed, [hlsFrame]);
  captured.exception.values[0].mechanism.handled = true;
  assert.equal(isDetached(captured), false, 'capture explicite');
});

// FRONTEND-L3 à L6, LA, LC, LD, M4, MA : index.html servi à la place d'un chunk legacy.
test('une page HTML exécutée comme chunk est jetée, une vraie erreur de syntaxe reste', () => {
  const isHtml = sourceFunction('src/utils/errorTracking.ts', 'isHtmlServedAsChunk', { lastValue, isNativeFrame });
  const chunk = (colno) => [{ filename: 'https://movix.test/assets/Search-legacy-D4lHRMoB.js', lineno: 3, colno }];
  assert.equal(isHtml(globalError('SyntaxError', "Unexpected token '<'", chunk(1)), ownBundle), true);
  assert.equal(isHtml(globalError('SyntaxError', "expected expression, got '<'", chunk(1)), ownBundle), true);
  assert.equal(isHtml(globalError('SyntaxError', "Unexpected token '<'", chunk(812)), ownBundle), false, 'pas en colonne 1');
  assert.equal(isHtml(globalError('SyntaxError', "Unexpected token '?'", chunk(1)), ownBundle), false);
  assert.equal(isHtml(globalError('SyntaxError', "Unexpected token '<'", [
    { filename: 'https://autre.test/assets/x-D4lHRMoB.js', lineno: 1, colno: 1 },
  ]), ownBundle), false, 'script étranger');
});

// FRONTEND-LI, M6, L9 : canevas refusé par le navigateur sur la coulure des fiches.
test('un canevas refusé rend la main au voile CSS sans retenter la même image', () => {
  let attempts = 0;
  const painted = [];
  const timer = { current: 0 };
  const signature = { current: 'ancienne' };
  const schedule = sourceFunction('src/components/details/useDripDither.ts', 'schedule', {
    useCallback: (callback) => callback,
    window: { setTimeout: (callback) => { callback(); return 0; } },
    timer, signature, failedSample: { current: null },
    frameRef: { current: {} }, canvasRef: { current: {} }, sample: {}, tint: null, src: 'https://image.test/a.jpg',
    paintDripDither: () => { attempts += 1; throw new DOMException('The object is in an invalid state.', 'InvalidStateError'); },
    setPainted: (value) => painted.push(value),
  });
  assert.doesNotThrow(schedule);
  assert.deepEqual(painted, [null]);
  assert.equal(signature.current, null);
  schedule();
  assert.equal(attempts, 1, 'la même image n’est pas repeinte');
});

// FRONTEND-ME, L8, M7 : Intl incomplet (Safari 13-14, Chrome 75) sur la page d'une saga.
test('les montants des sagas se replient quand Intl refuse les options récentes', async () => {
  const { formatCompactMoney, formatSignedPercent } = await import('../src/components/sagas/sagaFormat.ts');
  const RealNumberFormat = Intl.NumberFormat;
  Intl.NumberFormat = function NumberFormat(language, options = {}) {
    if (options.currencyDisplay === 'narrowSymbol') throw new RangeError('currencyDisplay must be either "code", "symbol", or "name"');
    if (options.notation === 'compact') throw new TypeError('Failed to initialize NumberFormat since used feature is not supported in the linked ICU version');
    if (options.signDisplay) throw new RangeError('signDisplay');
    return new RealNumberFormat(language, options);
  };
  try {
    const money = formatCompactMoney(1_280_000_000, 'en-US');
    assert.equal(money, new RealNumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(1_280_000_000));
    assert.match(formatCompactMoney(-5_000_000, 'en-US', true), /5,000,000/);
    assert.equal(formatSignedPercent(506, 'fr'), '+506 %');
  } finally {
    Intl.NumberFormat = RealNumberFormat;
  }
  assert.match(formatCompactMoney(1_280_000_000, 'en-US'), /1\.28B/, 'navigateur récent : forme abrégée');
});

// FRONTEND-M3, LG, LB : Pale Moon et releaseLock sur un flux terminé.
const fakeResponse = (chunks) => {
  const calls = { releaseLock: 0 };
  const queue = [...chunks];
  const reader = {
    closed: Promise.resolve(),
    read: async () => (queue.length ? { done: false, value: queue.shift() } : { done: true, value: undefined }),
    cancel: async () => {},
    releaseLock: () => {
      calls.releaseLock += 1;
      reader.closed = Promise.reject(new TypeError('The ReadableStream reader was released.'));
    },
  };
  return { calls, response: { headers: { get: () => null }, body: { getReader: () => reader } } };
};

test('un flux lu jusqu’au bout ne rend pas son verrou', async () => {
  class KisskhServiceError extends Error {}
  const read = sourceFunction('src/services/kisskhService.ts', 'readBoundedResponse', { KisskhServiceError });
  const done = fakeResponse([new Uint8Array([1, 2]), new Uint8Array([3])]);
  const buffer = await read(done.response, 1024);
  assert.deepEqual([...new Uint8Array(buffer)], [1, 2, 3]);
  assert.equal(done.calls.releaseLock, 0);

  const broken = fakeResponse(['pas des octets']);
  await assert.rejects(read(broken.response, 1024), KisskhServiceError);
  assert.equal(broken.calls.releaseLock, 1, 'un flux interrompu rend toujours son verrou');
});

// FRONTEND-M0 : une réponse sans nom faisait planter le portrait de la fiche.
test('une fiche de personne sans nom affiche une erreur de chargement', async () => {
  const states = [];
  const effect = sourceEffect('src/components/details/person/usePersonDetails.ts', 'combined_credits,external_ids', {
    id: 287, EMPTY: { person: null, credits: [], loading: true, error: null },
    setState: (state) => states.push(state), getTmdbLanguage: () => 'fr-FR', TMDB_API_KEY: 'test',
    axios: { get: async () => ({ data: '<!doctype html><title>Portail</title>' }), isAxiosError: () => false },
    mergePersonCredits: () => [], console: { error: noop },
  });
  effect();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(states.at(-1).error, 'failed');
  assert.equal(states.at(-1).person, null);
});
