import './setup';
import { deepStrictEqual as same, ok } from 'node:assert';
import { test } from 'node:test';
import { Player } from '../src/app/player/controller';

// Lecteur complet, avec une fausse vidéo et un faux service. Les attentes durent cent fois moins longtemps.
const wait = globalThis.setTimeout;
(globalThis as any).setTimeout = (run: () => void, ms = 0) => wait(run, ms / 100);
const settle = (ms: number) => new Promise((r) => wait(r, ms));

let found: any[] = [];
let renewed = 0;
(globalThis as any).location = { search: '' };
(globalThis as any).fetch = (address: string, o: any) => {
  const body = JSON.parse(o.body);
  const json = (value: any) => Promise.resolve({ ok: true, json: async () => value });
  if (address.endsWith('/sources')) return Promise.resolve(new Response(`${JSON.stringify(found)}\n`));
  if (address.endsWith('/embedTypes')) return json(Object.fromEntries(body.urls.map((u: string) => [u, 'voe'])));
  // Hébergeur muet.
  if (address.endsWith('/extract')) return new Promise(() => {});
  if (address.endsWith('/voltaflux')) return json({ url: `https://exemple.test/${++renewed}.mp4` });
  if (address.endsWith('/open')) return json({ path: `/${body.url.split('/').pop()}` });
  if (address.endsWith('/probe')) return json({});
  return Promise.reject(new Error('hors ligne'));
};
class Video extends EventTarget {
  paused = true;
  currentTime = 0;
  duration = 6000;
  buffered = { length: 0 };
  playbackRate = 1;
  src = '';
  getAttribute = () => this.src || null;
  removeAttribute = () => void (this.src = '');
  canPlayType = () => '';
  load() {}
  play = () => Promise.resolve();
  say = (name: string) => this.dispatchEvent(new Event(name));
}
const source = (o: any) => ({ id: o.streamUrl || o.embedUrl || 'demande', provider: 'FSTREAM', label: '', kind: 'file', headers: {}, subtitles: [], ...o });
const open = () => {
  const video = new Video();
  return { video, player: new Player(video as any, { type: 'movie', id: 550, title: 'Film', backdrop: null } as any, () => {}) };
};

test('VF à extraire chez un hébergeur muet : la VOSTFR prête est lancée après 4 s, pas 25', async () => {
  found = [source({ language: 'VF', embedUrl: 'https://exemple.test/e/1' }), source({ language: 'VOSTFR', streamUrl: 'https://exemple.test/vostfr.mp4' })];
  const start = Date.now();
  const { player } = open();
  while (player.phase === 'loading' && Date.now() - start < 1000) await settle(2);
  const seconds = (Date.now() - start) / 10;
  same(player.current && player.current.language, 'VOSTFR');
  ok(seconds < 15, `lancée après ${seconds} s`);
  player.close();
});
test('adresse à usage unique expirée : une neuve à la même position, puis la source suivante', async () => {
  found = [source({ language: 'VF', provider: 'VOLTAFLUX', onDemand: true }), source({ language: 'VF', provider: 'COFLIX', streamUrl: 'https://exemple.test/autre.mp4' })];
  const { player, video } = open();
  while (player.phase === 'loading') await settle(2);
  await settle(10);
  const read = async (at: number) => {
    video.say('playing');
    video.currentTime = at;
    video.say('timeupdate');
    video.say('error');
    await settle(10);
    video.say('loadedmetadata');
    return [video.src.split('/').pop(), video.currentTime];
  };
  same(await read(1200), ['2.mp4', 1200]);
  same(await read(2400), ['3.mp4', 2400]);
  // Deux pannes au même endroit : l'adresse n'y est pour rien.
  same(await read(2405), ['autre.mp4', 2405]);
  player.close();
});
