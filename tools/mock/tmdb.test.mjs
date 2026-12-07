import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCatalog } from './catalog.mjs';
import { handleTmdb } from './tmdb.mjs';

const TODAY = new Date('2026-12-07T00:00:00Z');
const catalog = createCatalog(TODAY);
const get = (url) => {
  const { pathname, searchParams } = new URL(url, 'http://mock');
  return handleTmdb(pathname, searchParams, catalog);
};
const normalize = (text) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

test('les listes sont paginées par 20', () => {
  const { status, body } = get('/3/movie/popular');
  assert.equal(status, 200);
  assert.equal(body.results.length, 20);
  assert.equal(body.total_results, 120);
  assert.equal(body.total_pages, 6);
});

test('une page après la dernière est vide, totaux inchangés', () => {
  const { body } = get('/3/movie/popular?page=7');
  assert.deepEqual(body.results, []);
  assert.equal(body.page, 7);
  assert.equal(body.total_pages, 6);
});

test('« à venir » ne contient que des sorties futures', () => {
  const { body } = get('/3/movie/upcoming');
  assert.ok(body.results.length > 0);
  for (const movie of body.results) assert.ok(movie.release_date > '2026-12-07');
  assert.ok(body.dates);
});

test('les tendances mêlent films et séries', () => {
  const types = new Set(get('/3/trending/all/day').body.results.map((r) => r.media_type));
  assert.deepEqual([...types].sort(), ['movie', 'tv']);
});

test('une fiche film ajoute les ressources demandées et ignore les autres', () => {
  const { status, body } = get('/3/movie/1001?append_to_response=credits,images,recommendations,release_dates,videos,bogus');
  assert.equal(status, 200);
  assert.equal(body.id, 1001);
  assert.ok(body.credits.cast.length >= 5);
  for (const member of body.credits.cast) assert.ok(member.profile_path);
  assert.ok(Array.isArray(body.images.logos));
  assert.ok(body.recommendations.results.length >= 10);
  assert.equal(body.release_dates.results[0].iso_3166_1, 'FR');
  assert.deepEqual(body.videos.results, []);
  assert.equal('bogus' in body, false);
});

test('une sous-ressource vaut la ressource ajoutée', () => {
  const appended = get('/3/movie/1001?append_to_response=credits').body.credits;
  assert.deepEqual(get('/3/movie/1001/credits').body, appended);
});

test('une fiche série donne ses saisons et son casting agrégé', () => {
  const { body } = get('/3/tv/2001?append_to_response=aggregate_credits,content_ratings');
  assert.equal(body.number_of_seasons, body.seasons.length);
  assert.ok(Array.isArray(body.aggregate_credits.cast[0].roles));
  assert.equal('episodes' in body.seasons[0], false);
});

test('une saison liste ses épisodes, une saison absente est introuvable', () => {
  const show = catalog.shows[0];
  const { body } = get('/3/tv/2001/season/1');
  assert.equal(body.episodes.length, show.seasons[0].episode_count);
  assert.equal(body.episodes[0].still_path, '/still-t2001s1e1.svg');
  assert.equal(get('/3/tv/2001/season/99').status, 404);
});

test('un identifiant absent répond 404 au format TMDB', () => {
  const { status, body } = get('/3/movie/550');
  assert.equal(status, 404);
  assert.equal(body.status_code, 34);
});

test('la recherche ignore accents et casse', () => {
  const { body } = get('/3/search/movie?query=riviere');
  assert.ok(body.results.length > 0);
  for (const movie of body.results) assert.ok(normalize(movie.title).includes('riviere'));
  const title = catalog.movies[0].title.toUpperCase();
  const ids = get(`/3/search/movie?query=${encodeURIComponent(title)}`).body.results.map((m) => m.id);
  assert.ok(ids.includes(1001));
});

test('la recherche multiple trouve aussi les personnes', () => {
  const firstName = catalog.people[0].name.split(' ')[0];
  const results = get(`/3/search/multi?query=${encodeURIComponent(firstName)}`).body.results;
  assert.ok(results.some((r) => r.media_type === 'person'));
});

test('discover filtre par genre', () => {
  const { body } = get('/3/discover/movie?with_genres=28');
  assert.ok(body.results.length > 0);
  for (const movie of body.results) assert.ok(movie.genre_ids.includes(28));
});

test('collections, personnes, genres et configuration répondent', () => {
  assert.equal(get('/3/collection/4001').body.parts.length, 3);
  assert.ok(get('/3/person/3001?append_to_response=combined_credits').body.combined_credits.cast.length > 0);
  assert.ok(get('/3/genre/movie/list').body.genres.length >= 10);
  assert.ok(get('/3/configuration').body.images.secure_base_url);
});

test('une route inconnue est signalée, un identifiant absent ne l’est pas', () => {
  const unknown = get('/3/inconnu');
  assert.equal(unknown.status, 404);
  assert.equal(unknown.unknownRoute, true);
  assert.equal(get('/3/movie/550').unknownRoute, undefined);
  assert.equal(get('/3/tv/2001/season/0').unknownRoute, undefined);
});

test('les vidéos d’une saison et la liste des plateformes répondent', () => {
  assert.deepEqual(get('/3/tv/2001/season/1/videos').body.results, []);
  assert.ok(Array.isArray(get('/3/watch/providers/movie').body.results));
  assert.ok(Array.isArray(get('/3/watch/providers/tv').body.results));
});

test('les identifiants TMDB réels écrits en dur dans le site reçoivent un élément inventé', () => {
  const saga = get('/3/collection/10');
  assert.equal(saga.status, 200);
  assert.equal(saga.body.id, 10);
  assert.equal(saga.body.parts.length, 3);
  const featured = get('/3/tv/108545');
  assert.equal(featured.status, 200);
  assert.equal(featured.body.id, 108545);
  assert.equal(featured.body.name, catalog.shows[0].name);
  assert.equal(get('/3/tv/108545/season/1').status, 200);
});
