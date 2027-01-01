import './setup';
import { deepStrictEqual as same } from 'node:assert';
import { test } from 'node:test';
import cases from '../../tests/fixtures/temps-regarde.json';
import * as store from '../src/app/lib/store';
import { viewOf } from '../src/app/lib/watched';
import { Player } from '../src/app/player/controller';
import { LivePlayer } from '../src/app/player/live';

for (const c of cases.view as any[])
  test(`temps regardé : ${c.name}`, () => {
    const view = viewOf({ type: c.type, id: c.id, season: c.season, episode: c.episode, animeMode: c.anime === null ? undefined : c.anime });
    same(view && { seasonNumber: null, episodeNumber: null, ...view }, c.view);
  });

// Lecteur complet, avec une fausse vidéo, une horloge à la main et un faux serveur.
let clock = 0;
performance.now = () => clock * 1000;
const tracked: any[] = [];
let status = 200;
(globalThis as any).location = { search: '' };
(globalThis as any).fetch = async (address: string, o: any) => {
  const body = JSON.parse(o.body);
  if (address.endsWith('/open')) return { ok: true, json: async () => ({ path: '/film' }) };
  if (!body.url || !body.url.endsWith('api/wrapped/track')) throw new Error('hors ligne');
  if (status === 200) tracked.push(JSON.parse(body.body));
  return { ok: true, json: async () => ({ status, body: '{}' }) };
};
(globalThis as any).HTMLMediaElement = { HAVE_CURRENT_DATA: 2 };
class Video extends EventTarget {
  readyState = 4;
  paused = true;
  videoWidth = 1920;
  currentTime = 0;
  duration = 6000;
  buffered = { length: 0 };
  playbackRate = 1;
  src = '';
  getAttribute = () => this.src || null;
  removeAttribute = () => void (this.src = '');
  canPlayType = () => '';
  load() {}
  play() {
    this.paused = false;
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
    this.say('pause');
  }
  say = (name: string) => this.dispatchEvent(new Event(name));
}
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise(setImmediate);
};
const source = { id: 's', streamUrl: 'https://exemple.test/film.mp4', headers: {}, kind: 'file', language: 'VF', subtitles: [] };
async function watching(): Promise<{ player: Player; video: Video; tick: () => Promise<boolean> }> {
  tracked.length = 0;
  status = 200;
  store.setJson('tv_account', { token: 'x.e30.x', userType: 'oauth', userId: 'u', profileId: 'a', name: '', avatar: null, age: 0 });
  store.set('privacy_data_collection', 'true', true);
  const video = new Video();
  const player = new Player(video as any, { type: 'movie', id: 550, title: 'Film', backdrop: null }, () => {});
  await settle();
  player.play(source as any, 0);
  await settle();
  video.say('playing');
  return { player, video, tick: () => (player as any).watched.tick() };
}
const seconds = () => tracked.map((x) => x.duration);

test('lecteur : pause, chargement, saut et veille ne comptent pas', async () => {
  const { player, video, tick } = await watching();
  clock += 10;
  video.pause();
  clock += 40;
  player.seek(3000);
  video.play();
  video.say('waiting');
  clock += 15;
  video.say('playing');
  clock += 10;
  player.seek(60);
  video.say('timeupdate');
  await tick();
  same(seconds(), [20]);
  clock += 8;
  player.pause();
  player.setVisible(false);
  await settle();
  clock += 3600;
  player.setVisible(true);
  await tick();
  same(seconds(), [20, 8]);
  video.play();
  video.say('playing');
  clock += 7;
  player.close();
  clock += 30;
  video.say('playing');
  await settle();
  same(seconds(), [20, 8, 7]);
  const date = new Date();
  same(tracked[0], { month: date.getMonth() + 1, year: date.getFullYear(), hourOfDay: date.getHours(), userId: 'u', profileId: 'a', type: 'viewing', duration: 20, contentType: 'movie', contentId: '550' });
});
test('lecteur : panne du serveur, le temps part une seule fois ; refus définitif, il est abandonné', async () => {
  const { player, tick } = await watching();
  clock += 30;
  status = 503;
  same(await tick(), true);
  status = 200;
  clock += 4;
  same(await tick(), false);
  await tick();
  same(seconds(), [34]);
  clock += 30;
  status = 403;
  same(await tick(), false);
  status = 200;
  player.close();
  await settle();
  same(seconds(), [34]);
});
test('lecteur : collecte refusée, choix pas encore reçu ou télé sans compte, rien ne part', async () => {
  for (const refuse of [() => store.set('privacy_data_collection', 'false', true), () => store.set('privacy_data_collection', null, true), () => store.set('tv_account', null)]) {
    const { player, tick } = await watching();
    refuse();
    clock += 30;
    await tick();
    clock += 20;
    player.close();
    await settle();
    same(seconds(), []);
  }
});
test('TV en direct : compte au nom de la chaîne, sans chargement, pause ni veille', async () => {
  tracked.length = 0;
  store.setJson('tv_account', { token: 'x.e30.x', userType: 'oauth', userId: 'u', profileId: 'a', name: '', avatar: null, age: 0 });
  store.set('privacy_data_collection', 'true', true);
  const channel = (id: string): any => ({ id, name: `Chaîne ${id}`, servers: [{ id, label: '', stream: { title: '', url: 'https://exemple.test/direct.m3u8', headers: {} } }] });
  const video = new Video();
  const player = new LivePlayer(video as any, [channel('un'), channel('deux')], channel('un'), () => {});
  const image = async () => {
    await settle();
    video.currentTime = 1;
    video.say('playing');
  };
  await settle();
  clock += 10;
  await image();
  clock += 12;
  player.toggle();
  clock += 30;
  player.toggle();
  video.say('playing');
  clock += 8;
  player.zap(1);
  clock += 9;
  await image();
  clock += 7;
  player.suspend();
  await settle();
  clock += 600;
  player.resume();
  await image();
  clock += 6;
  player.close();
  await settle();
  same(tracked.map((x) => [x.contentType, x.contentId, x.contentTitle, x.duration]), [
    ['live-tv', 'un', 'Chaîne un', 20],
    ['live-tv', 'deux', 'Chaîne deux', 7],
    ['live-tv', 'deux', 'Chaîne deux', 6],
  ]);
});
