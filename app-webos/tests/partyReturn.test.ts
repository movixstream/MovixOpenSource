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

for (const [mode, place] of [['pro', 160], ['lossless', 500]] as const) {
  test(`« Réessayer » en ${mode} : la vidéo a continué sans le salon, elle ne revient pas à la coupure`, () =>
    salon(({ party, video, dit, passe }) => {
      dit(100);
      passe(2);
      const { ticket, room, player } = party;
      party.leave();
      video.currentTime = 160;
      const retour: any = new Party(ticket, room, false, () => {}, () => {}, true);
      eq(Math.round(retour.resumeAt) < 110, true, 'la place gardée est celle de la coupure');
      retour.connect = retour.emit = () => {};
      retour.start(player, video);
      retour.onJoined('paul');
      retour.follow({ isPlaying: true, position: 500, updatedAt: Date.now(), updatedBy: 'hote', playbackRate: 1 });
      retour.tick();
      eq(Math.round(video.currentTime), place);
      retour.leave();
    }, { syncMode: mode }));
}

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

test('Hôte sur un épisode spécial : le salon reçoit la saison 0', () =>
  salon(({ party, envois, passe }) => {
    party.player.target = { type: 'tv', id: 1, season: 0, episode: 2, title: 'Série', backdrop: null };
    passe(2);
    const changes = envois.filter(([nom]) => nom === 'media:change');
    eq(changes.length, 1);
    eq(changes[0][1].seasonNumber, 0);
  }, { hostId: 'paul' }));

for (const [qui, change, attendu] of [['l’hôte', { hostId: 'paul' }, 1], ['un co-hôte', { coHosts: ['paul'] }, 0]] as const) {
  test(`Fin de la vidéo chez ${qui} : annoncée ${attendu} fois`, () =>
    salon(({ party, video, dit, passe, envois }) => {
      dit(100);
      passe(1);
      video.dispatchEvent(new Event('seeked'));
      passe(4);
      video.ended = video.paused = true;
      passe(3);
      eq(envois.filter(([nom, p]) => nom === 'playback:update' && p.reason === 'ended').length, attendu);
      eq(envois.filter(([nom, p]) => nom === 'playback:update' && p.reason === 'pause').length, 0);
    }, change));
}

for (const [syncMode, attendu] of [['lossless', 100], ['pro', 104]] as const) {
  test(`Saut vers le salon : place visée après un chargement de 4 s (${syncMode})`, () =>
    salon(({ party, video, dit }) => {
      dit(100);
      party.lead = 4;
      party.tick();
      eq(Math.round(video.currentTime), attendu);
    }, { syncMode }));
}

/** L'heure du serveur est celle de la télé. */
const alHeure = (party: any) => party.follower.addProbe(Date.now(), Date.now(), Date.now());

test('Pause demandée : un seul vote, et le temps restant', () =>
  salon(({ party, envois, passe }) => {
    alHeure(party);
    party.onMessage('vote:started', { requestedByNickname: 'Noé', requestedDuration: 120, endTime: Date.now() + 20000 });
    eq(party.voteLeft, 20);
    passe(6);
    party.count();
    eq(party.voteLeft, 14);
    party.castVote(true);
    party.castVote(false);
    eq(JSON.stringify(envois.filter(([nom]) => nom === 'vote:cast')), JSON.stringify([['vote:cast', { vote: true }]]));
    party.onMessage('vote:ended', {});
    eq(party.voteLeft, 0);
  }));

for (const [qui, change, attendu] of [['l’hôte', { hostId: 'paul' }, true], ['un co-hôte', { coHosts: ['paul'] }, true], ['un invité', {}, false], ['un invité, tout le monde commande', { controlMode: 'democratic' }, false]] as const) {
  test(`Pause minutée : ${attendu ? 'annulée' : 'pas annulée'} par ${qui}`, () =>
    salon(({ party, attend }) => {
      alHeure(party);
      party.onMessage('pause:timerStarted', { endTime: Date.now() + 90000 });
      eq(party.pauseLeft, 90);
      eq(party.canCancelPause, attendu);
      attend(90000);
      party.count();
      eq(party.pauseLeft, 0);
      eq(party.canCancelPause, false);
    }, change));
}

test('Pause annulée pendant une coupure : rien ne reste à l’écran', () =>
  salon(({ party }) => {
    alHeure(party);
    party.onMessage('pause:timerStarted', { endTime: Date.now() + 90000 });
    party.onLost();
    clearTimeout(party.retry);
    party.onJoined('paul');
    party.count();
    eq(party.pauseLeft, 0);
  }));

test('Synchro : le lecteur en avance dit quand il repart', () =>
  salon(({ party, video, dit, passe }) => {
    dit(100);
    passe(1);
    video.dispatchEvent(new Event('seeked'));
    passe(1);
    video.currentTime += 3;
    video.paused = true;
    party.seen = party.look();
    party.tick();
    eq(party.resumeIn, 3);
    passe(5);
    eq(party.resumeIn, 0);
    eq(video.paused, false);
  }, { syncMode: 'lossless' }));

test('Réseau perdu trop longtemps : le salon n’est pas dit fermé', () =>
  salon(({ party }) => {
    for (let i = 0; i <= 20; i++) {
      party.onLost();
      clearTimeout(party.retry);
    }
    eq(party.ending, 'dropped');
  }));

for (const [nom, reserve, pret] of [['pleine à 10 s', 10, true], ['qui peut encore grandir', 40, false]] as const) {
  test(`Synchro : 24 s d’avance exigées, réserve ${nom}`, () =>
    salon(({ party, video, envois, attend }) => {
      party.player.bufferTarget = reserve;
      (video as any).buffered = { length: 1, start: () => 0, end: () => video.currentTime + 12 };
      party.onMessage('lossless:state', { waitingFor: [], readyBuffers: { paul: 24 } });
      attend(10000);
      party.placing = 0;
      party.report(false);
      eq(envois.filter(([n]) => n === 'lossless:report').pop()![1].ready, pret);
    }, { syncMode: 'lossless' }));
}

test('Classique : la pause d’un invité ne tient pas, la lecture repart', () =>
  salon(({ party, video, dit, passe }) => {
    dit(100);
    party.tick();
    video.dispatchEvent(new Event('seeked'));
    passe(2);
    video.pause();
    passe(1);
    eq(video.paused, false);
  }, { syncMode: 'classic' }));

test('Réactions : une par seconde envoyée, plusieurs à l’écran', () =>
  salon(({ party, envois, attend }) => {
    party.react('🔥');
    party.react('🔥');
    attend(1000);
    party.react('🔥');
    eq(envois.filter(([e]) => e === 'reaction:send').length, 2);
    for (const id of ['a', 'b']) party.onMessage('reaction:received', { id, emoji: '🔥', senderNickname: 'Léa' });
    eq(party.reactions.length, 2);
  }));

test('Places du salon : de 2 à 50, jamais moins que les personnes présentes', () =>
  salon(({ party, envois }) => {
    party.members = ['a', 'b', 'c'].map((id) => ({ id, nickname: id }));
    for (const n of [0, 60, 12]) party.setSeats(n);
    eq(envois.filter(([e]) => e === 'room:setMaxParticipants').map(([, p]) => p.max).join(), '3,50,12');
    eq(party.room.maxParticipants, 12);
  }));

test('Hôte qui ouvre un autre titre : annoncé une fois pendant le chargement', () =>
  salon(({ party, envois }) => {
    party.room = { ...party.room, hostId: 'paul' };
    party.player.target = { type: 'movie', id: 2, title: 'Autre', backdrop: null };
    party.player.phase = 'loading';
    party.tick();
    party.tick();
    eq(envois.filter(([e]) => e === 'media:preparing').length, 1);
    party.player.phase = 'playing';
    party.tick();
    eq(envois.filter(([e]) => e === 'media:change').length, 1);
  }));
