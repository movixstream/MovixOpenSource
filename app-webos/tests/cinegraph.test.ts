import './setup';
import { deepStrictEqual as same } from 'node:assert';
import { test } from 'node:test';
import strings from 'virtual:strings';
import { chipOf, cineMap } from '../src/app/lib/cinegraph';

const crime = { id: 80, name: 'Crime' };
const scifi = { id: 878, name: 'Science-Fiction' };
const unknown = { id: 1, name: 'Inédit' };
const near = { id: 2, media_type: 'movie', title: 'Proche', release_date: '2015-01-01', poster_path: '/p.jpg', backdrop_path: '/b.jpg', genre_ids: [80, 878], vote_count: 5000, vote_average: 8, popularity: 50 };
const center = { ...near, id: 1, title: 'Centre', genres: [crime, scifi, unknown], credits: { cast: [], crew: [] }, keywords: { keywords: [] }, similar: { results: [near] }, recommendations: { results: [near] } };
(globalThis as any).location = { search: '' };
(globalThis as any).fetch = async (_: string, o: any) => {
  const { url } = JSON.parse(o.body);
  return { ok: true, json: async () => ({ status: 200, body: JSON.stringify(/\/movie\/1\?/.test(url) ? center : { keywords: [] }) }) };
};

test('Les genres portent le nom de l’appli, pas celui de TMDB', async () => {
  Object.assign(strings.fr, { genre_80: 'Policier', genre_878: 'Science-fiction' });
  const map = await cineMap({ type: 'movie', id: 1, title: 'Centre' });
  same(map.root.genres, ['Policier', 'Science-fiction', 'Inédit']);
  same(Object.keys(map.items).map((k) => chipOf(map.items[k])), ['Policier, Science-fiction']);
});
