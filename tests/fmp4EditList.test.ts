import assert from 'node:assert/strict';
import test from 'node:test';

import type { HlsConfig } from 'hls.js';

import { createEditListFragmentLoader, editListShift, shiftFragmentTimes } from '../src/utils/fmp4EditList.ts';

// Segments calqués sur ceux de Vodix (Game of Thrones S1E1, piste FR).

const int = (v: number) => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
const box = (type: string, body: number[]) => [...int(body.length + 8), ...[...type].map((c) => c.charCodeAt(0)), ...body];
const zeros = (n: number) => new Array<number>(n).fill(0);

function init(movieTs: number, mediaTs: number, edits: Array<[number, number]> | null, traks = 1) {
  const mvhd = box('mvhd', [...zeros(12), ...int(movieTs), ...zeros(4)]);
  const edts = edits ? box('edts', box('elst', [...zeros(4), ...int(edits.length), ...edits.flatMap(([d, t]) => [...int(d), ...int(t), ...int(0x10000)])])) : [];
  const trak = box('trak', [...box('tkhd', zeros(84)), ...edts, ...box('mdia', box('mdhd', [...zeros(12), ...int(mediaTs), ...zeros(4)]))]);
  return new Uint8Array([...box('ftyp', [...'iso5'].map((c) => c.charCodeAt(0))), ...box('moov', [...mvhd, ...Array(traks).fill(trak).flat()])]);
}

const segment = (baseTime: number, version: 0 | 1 = 0) => new Uint8Array([
  ...box('moof', [...box('mfhd', zeros(8)), ...box('traf', [...box('tfhd', zeros(8)), ...box('tfdt', version === 1 ? [1, 0, 0, 0, ...int(0), ...int(baseTime)] : [...zeros(4), ...int(baseTime)])])]),
  ...box('mdat', zeros(16)),
]);

const tfdt = (seg: Uint8Array) => {
  const at = new TextDecoder('latin1').decode(seg).indexOf('tfdt') + 4;
  const view = new DataView(seg.buffer, seg.byteOffset);
  return seg[at] === 1 ? Number(view.getBigUint64(at + 4)) : view.getUint32(at + 4);
};

test('une piste FR qui commence 2 s après l’image est décalée', () => {
  const shift = editListShift(init(1000, 48000, [[2021, -1], [0, 0]]));
  assert.equal(shift?.ticks, 2.021 * 48000);
});

test('le début du média (amorce du codec) est retranché du vide', () => {
  // Vide de 1993 ms, puis le son depuis 312/48000 s.
  assert.equal(editListShift(init(1000, 48000, [[1993, -1], [0, 312]]))?.ticks, 1993 * 48 - 312);
});

test('une image dont le vide compense le retard de composition est laissée telle quelle', () => {
  assert.equal(editListShift(init(1000, 24000, [[83, -1], [0, 1992]])), null);
});

test('liste à une entrée, sans edit list, plusieurs pistes ou octets quelconques : rien', () => {
  assert.equal(editListShift(init(1000, 48000, [[0, 1024]])), null);
  assert.equal(editListShift(init(1000, 48000, null)), null);
  assert.equal(editListShift(init(1000, 48000, [[2021, -1], [0, 0]], 2)), null);
  assert.equal(editListShift(new Uint8Array(0)), null);
  assert.equal(editListShift(new Uint8Array([0, 0, 0, 9, 0x6d])), null);
});

test('un décalage absurde est ignoré', () => {
  assert.equal(editListShift(init(1000, 48000, [[60_000, -1], [0, 0]])), null);
});

test('l’heure de début de chaque fragment est avancée du décalage', () => {
  const seg = segment(480_000);
  assert.equal(shiftFragmentTimes(seg, 97_008), true);
  assert.equal(tfdt(seg), 577_008);

  const wide = segment(480_000, 1);
  assert.equal(shiftFragmentTimes(wide, 97_008), true);
  assert.equal(tfdt(wide), 577_008);
});

test('un fragment qui sortirait de sa plage reste intact', () => {
  const seg = segment(10);
  assert.equal(shiftFragmentTimes(seg, -20), false);
  assert.equal(tfdt(seg), 10);
  assert.equal(shiftFragmentTimes(new Uint8Array([1, 2, 3]), 5), false);
});

type SuccessCallback = (response: { data: ArrayBuffer }, stats: object, context: object, details: null) => void;

class TransportLoader {
  callbacks!: { onSuccess: SuccessCallback };
  load(_context: unknown, _config: unknown, callbacks: { onSuccess: SuccessCallback }) { this.callbacks = callbacks; }
  abort() {}
  destroy() {}
}

function load(Loader: HlsConfig['loader'], frag: object, data: Uint8Array) {
  const loader = new Loader({} as never) as unknown as TransportLoader;
  let delivered: Uint8Array | undefined;
  (loader as unknown as { load: (...args: unknown[]) => void }).load({ frag, url: '' }, {}, { onSuccess: (response: { data: ArrayBuffer }) => { delivered = new Uint8Array(response.data); } });
  loader.callbacks.onSuccess({ data: data.buffer }, {}, {}, null);
  return delivered!;
}

test('le chargeur retire l’edit list et décale les fragments de la même piste', () => {
  const Loader = createEditListFragmentLoader(TransportLoader as unknown as HlsConfig['loader']);
  const initSegment = { sn: 'initSegment', url: 'https://cdn/fr/init.mp4' };
  const sent = load(Loader, initSegment, init(1000, 48000, [[2021, -1], [0, 0]]));
  assert.equal(new TextDecoder().decode(sent).includes('edts'), false);
  assert.equal(new TextDecoder().decode(sent).includes('free'), true);

  assert.equal(tfdt(load(Loader, { sn: 3, url: 'https://cdn/fr/3.m4s', initSegment }, segment(480_000))), 480_000 + 97_008);
  // Autre piste (image), sans décalage : intacte.
  const video = { sn: 'initSegment', url: 'https://cdn/video/init.mp4' };
  load(Loader, video, init(1000, 24000, [[83, -1], [0, 1992]]));
  assert.equal(tfdt(load(Loader, { sn: 3, url: 'https://cdn/video/3.m4s', initSegment: video }, segment(480_000))), 480_000);
  // Fragment chiffré : intact.
  assert.equal(tfdt(load(Loader, { sn: 4, url: 'x', encrypted: true, initSegment }, segment(480_000))), 480_000);
});
