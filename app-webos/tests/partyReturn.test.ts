import './setup';
import { strictEqual as eq } from 'node:assert';
import { test } from 'node:test';
import { Party } from '../src/app/lib/party';

/** Vidéo qui avance avec l'horloge ; un saut reste en cours tant que l'essai ne le termine pas. */
class Video extends EventTarget {
  duration = 6000; paused = false; ended = false; seeking = false; readyState = 4; playbackRate = 1; currentTime = 0;
  play() { this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
}

test('Fluide : coupé juste après son placement, il reprend où il était au lieu de sauter au salon', () => {
  (globalThis as any).document = { hidden: false };
  const target = { type: 'movie', id: 1, title: 'Film', backdrop: null };
  const media = { mediaType: 'movie', mediaId: '1', title: 'Film' };
  const room = { hostId: 'hote', isPublic: false, syncMode: 'pro', chatEnabled: true, controlMode: 'host-only', coHosts: [], media };
  const video = new Video();
  const player = { target, phase: 'playing', sources: [], current: null, live: true, speed: 1, open() {} };
  const party: any = new Party({ roomId: 'r', roomCode: 'ABCDEF', token: 't', nickname: 'Paul' }, room as any, false, () => {}, () => {});
  const now = Date.now;
  let clock = now();
  Date.now = () => clock;
  try {
    party.connect = () => {};
    party.start(player, video);
    const state = (position: number) => ({ isPlaying: true, position, updatedAt: clock, updatedBy: 'hote', playbackRate: 1 });
    party.onJoined('paul');
    party.follow(state(100));
    party.tick();
    eq(Math.round(video.currentTime), 100, 'placé sur le salon');
    party.onLost();
    video.dispatchEvent(new Event('seeked'));

    clock += 10_000;
    video.currentTime = 110;
    party.onJoined('paul2');
    party.follow(state(500));
    for (let i = 0; i < 40; i++) {
      party.tick();
      clock += 250;
      video.currentTime += 0.25;
    }
    eq(Math.round(video.currentTime), 120, 'la vidéo n’a pas sauté');
    eq(party.gap, 390);
  } finally {
    Date.now = now;
    party.leave();
  }
});

test('Retour après une coupure : le départ, reçu avec l’historique, s’affiche avant le retour', () => {
  const room = { hostId: 'hote', isPublic: false, syncMode: 'pro', chatEnabled: true, controlMode: 'host-only', coHosts: [], media: {} };
  const party: any = new Party({ roomId: 'r', roomCode: 'ABCDEF', token: 't', nickname: 'Paul' }, room as any, false, () => {}, () => {});
  const at = Date.now();
  const said = (id: string, ago: number) => ({ id, senderId: 'system', senderNickname: 'System', text: id, timestamp: at - ago, type: 'system' });
  party.members = [{ id: 'hote' }, { id: 'paul' }];
  party.onMessage('room:chat', said('retour', 0));
  party.onMessage('room:chat', said('départ', 3000));
  eq(party.recent.map((m: any) => m.id).join(), 'départ,retour');
  party.leave();
});
