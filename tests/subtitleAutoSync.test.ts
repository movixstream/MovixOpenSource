import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BUTTON_MIN_PEAK,
  BUTTON_MIN_Z,
  VOICE_BIN_SECONDS,
  alignWholeHistory,
  cueActivity,
  findOffset,
  isConfidentAlignment,
  pickConsensus,
  voiceLevelFromSpectrum,
  voiceTrackFromSamples,
  voiceWindow,
  type TimedCue,
} from '../src/services/subtitles/autoSync.ts';

/** Générateur pseudo-aléatoire reproductible (mulberry32). */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Répliques de 1 à 4 s séparées de 0,3 à 6 s, comme un vrai dialogue. */
function dialogue(seed: number, duration: number): TimedCue[] {
  const next = random(seed);
  const cues: TimedCue[] = [];
  let at = 2;
  while (at < duration) {
    const length = 1 + next() * 3;
    cues.push({ start: at, end: at + length });
    at += length + 0.3 + next() * 5.7;
  }
  return cues;
}

/**
 * Niveaux de voix mesurés sur [from, to[ quand les voix sont décalées de
 * `offset` par rapport aux sous-titres : fort pendant une réplique (déplacée),
 * faible ailleurs, avec du bruit.
 */
function listen(cues: TimedCue[], offset: number, from: number, to: number, seed: number) {
  const next = random(seed);
  const samples = new Map<number, number>();
  const speech = cues.map(cue => ({ start: cue.start + offset, end: cue.end + offset }));
  for (let i = Math.floor(from / VOICE_BIN_SECONDS); i < Math.floor(to / VOICE_BIN_SECONDS); i++) {
    const time = i * VOICE_BIN_SECONDS;
    const talking = speech.some(cue => time >= cue.start && time < cue.end);
    samples.set(i, (talking ? -1.5 : -4) + (next() - 0.5) * 0.8);
  }
  return samples;
}

test('voiceLevelFromSpectrum favours energy in the voice band', () => {
  const sampleRate = 48000;
  const spectrum = (loudFromHz: number, loudToHz: number) => {
    const bins = new Float32Array(1024).fill(-100);
    const binHz = sampleRate / 2 / bins.length;
    for (let i = 0; i < bins.length; i++) {
      if (i * binHz >= loudFromHz && i * binHz <= loudToHz) bins[i] = -30;
    }
    return bins;
  };
  const voice = voiceLevelFromSpectrum(spectrum(500, 2500), sampleRate);
  const rumble = voiceLevelFromSpectrum(spectrum(30, 200), sampleRate);
  assert.ok(voice !== null && rumble !== null);
  assert.ok(voice > rumble + 1, `${voice} devrait dépasser nettement ${rumble}`);
  assert.equal(voiceLevelFromSpectrum(new Float32Array(1024).fill(-Infinity), sampleRate), null);
});

test('cueActivity marks the bins covered by a cue', () => {
  const activity = cueActivity([{ start: 1.5, end: 3 }, { start: 4.5, end: 9 }], 0.5, 6, 0.5);
  assert.deepEqual(Array.from(activity), [0, 0, 1, 1, 1, 0]);
});

for (const offset of [2.35, -4.1, 0]) {
  test(`the button window finds a ${offset} s shift`, () => {
    const cues = dialogue(7, 600);
    const samples = listen(cues, offset, 250, 300, 11);
    const window = voiceWindow(samples, 300);
    assert.ok(window, 'la fenêtre de voix doit être exploitable');
    const match = findOffset(window.values, window.start, cues, VOICE_BIN_SECONDS, 20, BUTTON_MIN_PEAK, BUTTON_MIN_Z);
    assert.ok(match, 'un décalage doit être trouvé');
    assert.ok(Math.abs(match.offset - offset) <= 0.1, `trouvé ${match.offset}, attendu ${offset}`);
  });
}

test('the button window refuses voices that do not follow the subtitles', () => {
  const cues = dialogue(7, 600);
  const unrelated = listen(dialogue(99, 600), 0, 250, 300, 11);
  const window = voiceWindow(unrelated, 300);
  assert.ok(window);
  assert.equal(findOffset(window.values, window.start, cues, VOICE_BIN_SECONDS, 20, BUTTON_MIN_PEAK, BUTTON_MIN_Z), null);
});

test('voiceWindow refuses flat sound and too little listening', () => {
  const flat = new Map<number, number>();
  for (let i = 2500; i < 3000; i++) flat.set(i, -2);
  assert.equal(voiceWindow(flat, 300), null);
  const short = listen(dialogue(7, 600), 0, 297, 300, 3);
  assert.equal(voiceWindow(short, 300), null);
});

test('pickConsensus needs enough estimates that agree, spread over the film', () => {
  const spaced = (offsets: number[], step = 1) => offsets.map((offset, index) => ({ offset, at: 100 + index * step }));
  assert.equal(pickConsensus(spaced([1.2, 1.25, 1.3, 1.2, 1.15, 6]), 5, 0.6, 4), 1.2);
  assert.equal(pickConsensus(spaced([1.2, 1.25, 6, 7, 8]), 5, 0.6), null);
  assert.equal(pickConsensus(spaced([1.2, 1.25, 1.3, 9]), 3, 0.5), 1.25);
  assert.equal(pickConsensus([], 3, 0.5), null);
  // Cinq estimations collées sur 1,6 s de film reposent sur la même écoute.
  assert.equal(pickConsensus(spaced([1.2, 1.25, 1.3, 1.2, 1.15], 0.4), 5, 0.6, 4), null);
});

test('voiceTrackFromSamples waits for 45 s of listening', () => {
  const cues = dialogue(5, 600);
  assert.equal(voiceTrackFromSamples(listen(cues, 0, 0, 30, 1)), null);
  const track = voiceTrackFromSamples(listen(cues, 0, 100, 160, 1));
  assert.ok(track);
  assert.equal(track.mask[999], 0);
  assert.equal(track.mask[1000], 1);
});

test('alignWholeHistory finds the shift over the whole listening and trusts it', () => {
  const cues = dialogue(21, 1800);
  // Écoute en deux morceaux, comme après un saut dans le film.
  const samples = new Map([
    ...listen(cues, 7.3, 60, 400, 4),
    ...listen(cues, 7.3, 900, 1100, 5),
  ]);
  const voice = voiceTrackFromSamples(samples);
  assert.ok(voice);
  const alignment = alignWholeHistory(cues, voice, 30);
  assert.ok(alignment);
  assert.ok(Math.abs(alignment.offset - 7.3) <= 0.15, `trouvé ${alignment.offset}`);
  assert.ok(isConfidentAlignment(alignment), JSON.stringify(alignment));
});

test('alignWholeHistory does not trust subtitles of another video', () => {
  const cues = dialogue(21, 1800);
  const voice = voiceTrackFromSamples(listen(dialogue(77, 1800), 0, 60, 400, 4));
  assert.ok(voice);
  assert.equal(isConfidentAlignment(alignWholeHistory(cues, voice, 30)), false);
});
