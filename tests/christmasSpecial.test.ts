// Rangée « Spécial Noël » et saison du thème : les filtres de chaque ambiance,
// le compte à rebours et les dates d'ouverture. Une saison fausse allumerait
// le décor hors décembre ; un filtre faux remplirait la rangée « en famille »
// de films qui n'en sont pas.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CHRISTMAS_MOODS,
  christmasQuery,
  daysUntilChristmas,
  isChristmasMood,
} from '../src/utils/christmasSpecial.ts';

test('chaque ambiance demande des films sortis avant la date limite, sans contenu adulte', () => {
  const now = new Date(2026, 11, 8);
  for (const mood of CHRISTMAS_MOODS) {
    const query = christmasQuery(mood, 'fr-FR', 2, now);
    assert.equal(query['primary_release_date.lte'], '2026-09-08', mood);
    assert.equal(query.include_adult, 'false', mood);
    assert.equal(query.language, 'fr-FR', mood);
    assert.equal(query.page, 2, mood);
    // Mot-clé « christmas » de TMDB : sans lui, la rangée n'a plus rien de Noël.
    assert.match(String(query.with_keywords), /(^|\|)207317(\||$)/, mood);
  }
});

test('« en famille » reste tout public, les autres écartent l\'horreur', () => {
  const now = new Date(2026, 11, 8);
  const family = christmasQuery('family', 'fr-FR', 1, now);
  assert.equal(family['certification.lte'], 'PG');
  assert.equal(family.certification_country, 'US');
  assert.equal(christmasQuery('fun', 'fr-FR', 1, now).with_genres, 35);
  assert.equal(christmasQuery('love', 'fr-FR', 1, now).with_genres, 10749);
  for (const mood of ['fun', 'love'] as const) {
    assert.match(String(christmasQuery(mood, 'fr-FR', 1, now).without_genres), /(^|\|)27(\||$)/, mood);
  }
});

test('les ambiances inconnues sont refusées', () => {
  assert.equal(isChristmasMood('family'), true);
  assert.equal(isChristmasMood('terror'), false);
  assert.equal(isChristmasMood(null), false);
});

test('le compte à rebours tombe à zéro le 25 décembre', () => {
  assert.equal(daysUntilChristmas(new Date(2026, 11, 1, 23, 59)), 24);
  assert.equal(daysUntilChristmas(new Date(2026, 11, 25, 0, 1)), 0);
  assert.equal(daysUntilChristmas(new Date(2026, 11, 26)), -1);
  assert.equal(daysUntilChristmas(new Date(2026, 10, 30)), 25);
});
