const test = require('node:test');
const assert = require('node:assert/strict');
const { movieReleaseDays } = require('../movieReleases');
const cases = require('../../../../tests/fixtures/dates-de-sortie.json');

for (const { nom, date, sorties, cinema, home } of cases) {
  test(`dates de sortie : ${nom}`, () => {
    const results = sorties.map(([country, type, day]) => ({ iso_3166_1: country, release_dates: [{ type, release_date: `${day}T00:00:00.000Z` }] }));
    assert.deepEqual(movieReleaseDays({ release_date: date, release_dates: { results } }), { cinema, home });
  });
}
