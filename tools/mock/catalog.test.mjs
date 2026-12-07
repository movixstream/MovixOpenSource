import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCatalog, imageLabel } from './catalog.mjs';

const TODAY = new Date('2026-12-07T00:00:00Z');
const catalog = createCatalog(TODAY);
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

test('le catalogue est identique d’un lancement à l’autre', () => {
  assert.deepEqual(createCatalog(TODAY), catalog);
});

test('le catalogue contient les quantités et identifiants prévus', () => {
  assert.deepEqual(catalog.movies.map((m) => m.id), range(1001, 1120));
  assert.deepEqual(catalog.shows.map((s) => s.id), range(2001, 2080));
  assert.deepEqual(catalog.people.map((p) => p.id), range(3001, 3060));
  assert.deepEqual(catalog.collections.map((c) => c.id), range(4001, 4006));
  for (const collection of catalog.collections) {
    assert.equal(collection.parts.length, 3);
    for (const part of collection.parts) {
      const movie = catalog.movies.find((m) => m.id === part.id);
      assert.equal(movie.belongs_to_collection.id, collection.id);
    }
  }
});

test('les titres de films sont uniques, avec des accents et des genres connus', () => {
  const titles = catalog.movies.map((m) => m.title);
  assert.equal(new Set(titles).size, titles.length);
  assert.ok(titles.some((t) => t.includes('Rivière')), 'aucun titre avec « Rivière »');
  const genreIds = new Set(catalog.genres.movie.map((g) => g.id));
  for (const movie of catalog.movies) {
    assert.ok(movie.genre_ids.length > 0);
    for (const id of movie.genre_ids) assert.ok(genreIds.has(id), `genre ${id} inconnu`);
    assert.match(movie.poster_path, /^\/poster-m\d+\.svg$/);
  }
});

test('les sorties se répartissent entre passé et avenir', () => {
  const day = '2026-12-07';
  assert.equal(catalog.today, day);
  assert.ok(catalog.movies.filter((m) => m.release_date > day).length >= 10);
  assert.ok(catalog.movies.filter((m) => m.release_date < day).length >= 100);
});

test('chaque série a 1 à 4 saisons de 6 à 10 épisodes', () => {
  for (const show of catalog.shows) {
    assert.ok(show.seasons.length >= 1 && show.seasons.length <= 4);
    for (const season of show.seasons) {
      assert.ok(season.episode_count >= 6 && season.episode_count <= 10);
      assert.equal(season.episodes.length, season.episode_count);
    }
  }
});

test('seules les séries en cours ont un prochain épisode', () => {
  for (const show of catalog.shows) {
    assert.equal(show.next_episode_to_air !== null, show.status === 'Returning Series', `série ${show.id}`);
  }
});

test('imageLabel nomme chaque clé d’image', () => {
  assert.equal(imageLabel('m1001'), catalog.movies[0].title);
  assert.equal(imageLabel('t2001s1'), `${catalog.shows[0].name} — Saison 1`);
  assert.equal(imageLabel('t2001s1e3'), 'S1 · E3');
  assert.equal(imageLabel('p3001'), catalog.people[0].name);
  assert.equal(imageLabel('c4001'), catalog.collections[0].name);
  assert.equal(imageLabel('zzz'), null);
});
