import './setup';
import { deepStrictEqual as same, strictEqual as eq } from 'node:assert';
import { test } from 'node:test';
import { votesRating } from '../src/app/lib/members';
import { unseen } from '../src/app/lib/rows';
import { people, popular } from '../src/app/lib/tmdb';

const items = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_x, n) => ({ id: from + n, type: 'movie' })) as any[];
const ids = (l: any[]) => l.map((i) => i.id);

test('doublons : complétés jusqu\'à huit, et un Top 10 compte comme déjà montré', () => {
  const seen = new Set<string>();
  eq(unseen(items(1, 10), seen, true).length, 10);
  // Cinq nouveaux : trois déjà vus reviennent, à leur place.
  same(ids(unseen(items(6, 15), seen, false)), [6, 7, 8, 11, 12, 13, 14, 15]);
  same(ids(unseen(items(1, 30), seen, false)), ids(items(16, 30)));
  // Un classement garde ses rangs.
  eq(unseen(items(1, 10), seen, true).length, 10);
});
test('distribution : le réalisateur d\'abord, chaque personne une fois, dans l\'ordre de TMDB', () => {
  const r = people('movie', {
    credits: {
      crew: [{ id: 1, name: 'Clint', job: 'Director' }, { id: 9, name: 'Nick', job: 'Writer' }],
      cast: [{ id: 2, name: 'Bee', character: 'Thao' }, { id: 1, name: 'Clint', character: 'Walt' }, { id: 2, name: 'Bee', character: 'Autre' }],
    },
  });
  same(r.makers, ['Clint']);
  same(r.cast.map((c) => [c.id, c.role]), [[1, 'search_job_directing · Walt'], [2, 'Thao']]);
  same(people('tv', { created_by: [{ id: 4, name: 'Vince' }] }).cast.map((c) => c.role), ['cast_created']);
});
test('note Movix : cinquante votes d\'un même côté, arrondie vers le bas', () => {
  eq(votesRating({ likes: 49, dislikes: 49 }), null);
  eq(votesRating({ likes: 50, dislikes: 10 }), 8.3);
});
test('IMDb : deux échecs de suite, et la recherche s\'en passe', async () => {
  const late = () => new Promise<any[]>(() => {});
  same(await popular(async () => [1]), [1]);
  same(await popular(late, 5), []);
  same(await popular(late, 5), []);
  same(await popular(async () => [1]), []);
});
