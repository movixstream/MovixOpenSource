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

/** Salon Fluide qui joue, avec un invité ; [passe] avance l'horloge et la vidéo, un quart de seconde à la fois. */
function salon(essai: (s: { party: any; video: Video; dit: (position: number) => void; attend: (ms: number) => void; passe: (secondes: number) => void; envois: [string, any][] }) => void, change: any = {}) {
  (globalThis as any).document = { hidden: false };
  // Sans la place gardée par l'essai précédent.
  while (localStorage.length) localStorage.removeItem(localStorage.key(0)!);
  const target = { type: 'movie', id: 1, title: 'Film', backdrop: null };
  const media = { mediaType: 'movie', mediaId: '1', title: 'Film' };
  const room = { hostId: 'hote', isPublic: false, syncMode: 'pro', chatEnabled: true, controlMode: 'host-only', coHosts: [], media, ...change };
  const video = new Video();
  const player = { target, phase: 'playing', sources: [], current: null, live: true, speed: 1, open() {} };
  const party: any = new Party({ roomId: 'r', roomCode: 'ABCDEF', token: 't', nickname: 'Paul' }, room as any, false, () => {}, () => {});
  const now = Date.now;
  let clock = now();
  Date.now = () => clock;
  try {
    const envois: [string, any][] = [];
    party.connect = () => {};
    party.emit = (event: string, payload: any) => envois.push([event, payload]);
    party.start(player, video);
    party.onJoined('paul');
    essai({
      party,
      video,
      envois,
      dit: (position) => party.follow({ isPlaying: true, position, updatedAt: clock, updatedBy: 'hote', playbackRate: 1 }),
      attend: (ms) => (clock += ms),
      passe: (secondes) => {
        for (let i = 0; i < secondes * 4; i++) {
          party.tick();
          clock += 250;
          if (!video.paused) video.currentTime += 0.25;
        }
      },
    });
  } finally {
    Date.now = now;
    party.leave();
  }
}

for (const [nom, remarquee] of [['remarquée tout de suite', 0], ['remarquée 4 s trop tard', 4000]] as const) {
  test(`Fluide : coupé juste après son placement, il reprend où il était au lieu de sauter au salon (coupure ${nom})`, () =>
    salon(({ party, video, dit, attend, passe }) => {
      dit(100);
      party.tick();
      eq(Math.round(video.currentTime), 100, 'placé sur le salon');
      party.onLost(remarquee);
      video.dispatchEvent(new Event('seeked'));
      attend(7000 - remarquee);
      party.tick(); // le suivi tourne aussi pendant la coupure
      video.currentTime = 110;
      party.onJoined('paul2');
      dit(500);
      passe(10);
      eq(Math.round(video.currentTime), 120, 'la vidéo n’a pas sauté');
      eq(party.gap, 390);
    }));
}

test('Fluide : en pause pendant son placement, il reprend où il était', () =>
  salon(({ party, video, dit, passe }) => {
    dit(100);
    party.tick();
    video.dispatchEvent(new Event('seeked'));
    video.currentTime = 97; // la vidéo a mis 3 s à charger : encore à placer
    passe(0.5);
    video.pause();
    passe(8);
    video.play();
    const place = video.currentTime;
    passe(4);
    eq(Math.round(video.currentTime - place), 4, 'la vidéo n’a pas sauté');
  }));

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

test('Synchro : la télé donne son écart à l’hôte, toutes les 2 s', () =>
  salon(({ dit, passe, envois }) => {
    dit(0);
    passe(6);
    const ecarts = envois.filter(([event]) => event === 'sync:drift');
    eq(ecarts.length, 3);
    eq(Math.abs(ecarts[2][1].seconds) < 0.5, true);
  }, { syncMode: 'lossless' }));

test('Synchro : en pause pour soi, une coupure ne relance pas la vidéo', () =>
  salon(({ party, video, dit, attend, passe }) => {
    dit(100);
    passe(1);
    video.dispatchEvent(new Event('seeked'));
    passe(4);
    video.pause();
    passe(2);
    const place = video.currentTime;
    party.onLost(0);
    attend(10000);
    party.onJoined('paul2');
    dit(120);
    passe(4);
    eq(video.paused, true, 'toujours en pause');
    eq(video.currentTime, place, 'au même endroit');
    video.play();
    passe(1);
    eq(Math.abs(video.currentTime - party.positionAt(party.playback)) < 1.1, true, 'Lecture : retour sur le salon');
  }, { syncMode: 'lossless' }));

for (const syncMode of ['pro', 'lossless']) {
  test(`En pause pour soi, « Rejoindre » est proposé et ramène au salon (${syncMode})`, () =>
    salon(({ party, video, dit, passe }) => {
      dit(100);
      passe(1);
      video.dispatchEvent(new Event('seeked'));
      passe(4);
      eq(party.gap, null, 'avec le salon, rien à rejoindre');
      video.pause();
      passe(12);
      eq(party.gap, 12);
      eq(video.paused, true, 'la pause reste à lui');
      party.rejoin();
      passe(1);
      eq(video.paused, false);
      eq(Math.abs(video.currentTime - party.positionAt(party.playback)) < 1.1, true, 'sur l’image du salon');
      eq(party.gap, null);
    }, { syncMode }));
}

test('Pause du salon en Fluide : en avance, il s’arrête sans reculer', () =>
  salon(({ party, video, dit, passe }) => {
    dit(100);
    passe(1);
    video.dispatchEvent(new Event('seeked'));
    passe(4);
    const place = video.currentTime;
    party.follow({ isPlaying: false, position: place - 1, updatedAt: Date.now(), updatedBy: 'hote', playbackRate: 1 });
    party.tick();
    eq(video.paused, true);
    eq(video.currentTime, place);
  }));

test('« Ne plus attendre » : une personne à la fois', () =>
  salon(({ party, envois }) => {
    party.room = { ...party.room, hostId: 'paul' };
    party.waitingFor = [{ id: 'a', nickname: 'Léa' }, { id: 'b', nickname: 'Tom' }];
    party.stopWaiting(party.skippable[0]);
    eq(JSON.stringify(envois.filter(([nom]) => nom === 'lossless:skip')), JSON.stringify([['lossless:skip', { participantId: 'a' }]]));
  }, { syncMode: 'lossless' }));

test('Hôte passé à l’épisode suivant : sa place se reconnaît après un arrêt de l’appli', () =>
  salon(({ party, passe }) => {
    party.player.target = { type: 'tv', id: 1, season: 1, episode: 3, title: 'Série', backdrop: '/b.jpg', imdbId: 'tt1' };
    passe(2);
    const place = JSON.parse(localStorage.getItem('movix_party_seat')!);
    const media = { mediaType: 'tv', mediaId: '1', seasonNumber: 1, episodeNumber: 3, title: 'Série' };
    const room = { hostId: 'x', isPublic: false, syncMode: 'pro', chatEnabled: true, controlMode: 'host-only', coHosts: [], media };
    const retour: any = new Party({ roomId: 'r', roomCode: 'ABCDEF', token: 't', nickname: 'Paul' }, room as any, false, () => {}, () => {});
    eq(retour.resumeAt, place.position);
    retour.leave();
  }, { hostId: 'paul' }));
