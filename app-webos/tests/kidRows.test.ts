import './setup';
import { deepStrictEqual as same, strictEqual as eq } from 'node:assert';
import { test } from 'node:test';
import { ageOf } from '../src/app/lib/age';
import * as store from '../src/app/lib/store';
import { list, row } from '../src/app/lib/tmdb';

(globalThis as any).location = { search: '' };

test('âge : toutes les entrées d’un pays sont lues', () => {
  const results = [{ iso_3166_1: 'FR', rating: 'NR' }, { iso_3166_1: 'US', rating: 'TV-MA' }, { iso_3166_1: 'FR', rating: '12' }];
  eq(ageOf('tv', { content_ratings: { results } }), 12);
});

test('rangée d’un profil limité : remplie avec les pages suivantes, quatre listes au plus', async () => {
  const asked: string[] = [];
  (globalThis as any).fetch = async (_url: string, o: any) => {
    const u = new URL(JSON.parse(o.body).url);
    let body: any;
    if (u.pathname.indexOf('/discover/movie') >= 0) {
      const page = Number(u.searchParams.get('page'));
      const country = u.searchParams.get('certification_country');
      asked.push(`${country}${page}`);
      const base = (country === 'FR' ? 1000 : 2000) + page * 100;
      body = { total_pages: 9, results: Array.from({ length: 20 }, (_x, n) => ({ id: base + n, title: 'x', poster_path: '/p.jpg' })) };
    } else {
      // Un titre sur cinq est permis.
      const id = Number(/movie\/(\d+)/.exec(u.pathname)![1]);
      body = { results: [{ iso_3166_1: 'FR', release_dates: [{ type: 3, certification: id % 5 ? '16' : 'TP' }] }] };
    }
    return { ok: true, status: 200, json: async () => ({ status: 200, body: JSON.stringify(body) }) };
  };
  store.setPrefs({ kids: 7 });
  const spec: any = { id: 'x', path: '/movie/popular', params: {}, type: 'movie' };
  eq((await list(spec)).items.length, 8);
  asked.length = 0;
  const found = await row(spec);
  eq(found.items.length, 16);
  same(asked.sort(), ['FR2', 'US2']);
});
