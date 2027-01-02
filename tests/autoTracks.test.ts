import assert from 'node:assert/strict';
import test from 'node:test';
import { pickAutoAudio, pickAutoSubtitle } from '../src/utils/autoTracks.ts';
import cases from './fixtures/sous-titres.json' with { type: 'json' };

type Track = { id: string; lang: string; forced?: boolean; isDefault?: boolean };

for (const c of cases.subtitles) test(`sous-titres : ${c.name}`, () => {
  const track = pickAutoSubtitle<Track>({ wanted: 'wanted' in c ? c.wanted : null, audio: c.audio, vostfr: c.vostfr, source: c.source, online: c.online });
  assert.equal(track?.id ?? null, c.expected);
});

for (const c of cases.audio) test(`son : ${c.name}`, () => {
  assert.equal(pickAutoAudio(c.tracks, c.wanted, c.original), c.expected);
});
