import './setup';
import { deepStrictEqual as same, rejects } from 'node:assert';
import { test } from 'node:test';
import { releases } from '../src/app/lib/releases';

/** Adresses en panne pour l'essai en cours ; le reste répond par une liste vide. */
let down = /^$/;
const film = { id: 1, title: 'Un film', overview: 'Résumé', poster_path: '/p.jpg', release_date: '2030-01-10' };
(globalThis as any).location = { search: '' };
(globalThis as any).fetch = async (_: string, o: any) => {
  const { url } = JSON.parse(o.body);
  const body = /discover\/movie/.test(url) ? { results: [film], total_pages: 1 } : { results: [], entries: [], total_pages: 1 };
  return { ok: true, json: async () => (down.test(url) ? { status: 500, body: '' } : { status: 200, body: JSON.stringify(body) }) };
};
/** Un jour différent par essai : l'appli garde les réponses déjà reçues. */
const missing = async (day: number, broken: RegExp) => {
  down = broken;
  return (await releases(new Date(2030, 0, day, 12))).partial;
};

test('Calendrier entier : rien à signaler', async () => same(await missing(1, /^$/), false));
test('Calendrier sans le planning des animés : une partie manque', async () => same(await missing(2, /anime\/planning/), true));
test('Calendrier sans les épisodes du moment : une partie manque', async () => same(await missing(3, /[?&]air_date/), true));
test('Calendrier sans aucune sortie ni titre suivi : panne', async () => {
  down = /./;
  await rejects(releases(new Date(2030, 0, 4, 12)));
});
