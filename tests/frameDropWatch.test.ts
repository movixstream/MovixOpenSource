import assert from 'node:assert/strict';
import test from 'node:test';

import {
  FRAME_DROP_WINDOW_MS,
  isFrameDropWindowBad,
  watchFrameDrops,
} from '../src/utils/frameDropWatch.ts';

test('une fenêtre qui perd la plupart de ses images est mauvaise', () => {
  // 24 i/s pendant 4 s, 5 seulement affichées par seconde.
  assert.equal(isFrameDropWindowBad({ total: 0, dropped: 0 }, { total: 96, dropped: 76 }), true);
});

test('quelques images perdues ne comptent pas', () => {
  assert.equal(isFrameDropWindowBad({ total: 100, dropped: 2 }, { total: 196, dropped: 10 }), false);
});

test('trop peu d\'images pour juger', () => {
  assert.equal(isFrameDropWindowBad({ total: 0, dropped: 0 }, { total: 10, dropped: 10 }), false);
});

test('compteurs remis à zéro : pas de fausse alerte', () => {
  assert.equal(isFrameDropWindowBad({ total: 500, dropped: 300 }, { total: 40, dropped: 0 }), false);
});

type FakeVideo = {
  paused: boolean;
  seeking: boolean;
  readyState: number;
  playbackRate: number;
  frames: { total: number; dropped: number };
  getVideoPlaybackQuality: () => { totalVideoFrames: number; droppedVideoFrames: number };
};

const fakeVideo = (): FakeVideo => {
  const video: FakeVideo = {
    paused: false,
    seeking: false,
    readyState: 4,
    playbackRate: 1,
    frames: { total: 0, dropped: 0 },
    getVideoPlaybackQuality: () => ({ totalVideoFrames: video.frames.total, droppedVideoFrames: video.frames.dropped }),
  };
  return video;
};

test('alerte après deux fenêtres mauvaises d\'affilée, pas avant', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  (globalThis as { document?: unknown }).document = { visibilityState: 'visible' };
  const video = fakeVideo();
  let alerts = 0;
  const stop = watchFrameDrops(video as unknown as HTMLVideoElement, () => { alerts += 1; });

  const tick = (total: number, dropped: number) => {
    video.frames.total += total;
    video.frames.dropped += dropped;
    t.mock.timers.tick(FRAME_DROP_WINDOW_MS);
  };

  tick(0, 0); // premier relevé
  tick(96, 76);
  assert.equal(alerts, 0);
  tick(96, 76);
  assert.equal(alerts, 1);

  // En pause, la mesure repart de zéro.
  tick(96, 76);
  video.paused = true;
  tick(96, 76);
  video.paused = false;
  tick(96, 76);
  tick(96, 76);
  assert.equal(alerts, 1);

  stop();
});
