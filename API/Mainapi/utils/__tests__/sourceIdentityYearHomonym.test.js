'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

// « Top Boy » : série Channel 4 de 2011 (41889) et suite Netflix de 2019
// (93544), même créateur et mêmes acteurs. FStream n'a que la seconde.
const tmdbCachePath = path.join(__dirname, '..', 'tmdbCache.js');
const shows = {
  41889: { id: 41889, name: 'Top Boy', original_name: 'Top Boy', first_air_date: '2011-10-31',
    poster_path: '/iBqgEMnbleoeLqdadlvBGDxVvKb.jpg', created_by: [{ name: 'Ronan Bennett' }] },
  93544: { id: 93544, name: 'Top Boy', original_name: 'Top Boy', first_air_date: '2019-09-13',
    poster_path: '/mGZpOEaLZTRzWeQMq5SZM5BbDZg.jpg', created_by: [{ name: 'Ronan Bennett' }] },
};
require.cache[tmdbCachePath] = {
  id: tmdbCachePath, filename: tmdbCachePath, loaded: true,
  exports: {
    searchTmdb: async (_url, _key, _type, query, params) => ({
      results: Object.values(shows).filter(show => show.name === query
        && show.first_air_date.startsWith(String(params.first_air_date_year))),
    }),
    fetchTmdbImages: async (_url, _key, id) => ({
      posters: [{ file_path: id === 93544 ? '/jAz9AZpznu3ELhUp1XiMEeQv2Se.jpg' : '/autre.jpg' }], backdrops: [],
    }),
    fetchTmdbAlternativeTitles: async () => ({ titles: [] }),
    fetchTmdbCredits: async () => ({ cast: [{ name: 'Ashley Walters' }, { name: 'Kane Robinson' }], crew: [] }),
  },
};
const { createIdentityVerifier, parseSourceIdentity } = require('../sourceIdentity');

const page = `<html><head><script type="application/ld+json">[{"@type":"TVSeries","name":"Top Boy - Saison 1",
"image":"https://image.tmdb.org/t/p/original/jAz9AZpznu3ELhUp1XiMEeQv2Se.jpg",
"actor":[{"name":"Kane Robinson"},{"name":"Ashley Walters"}]}]</script></head><body>
<h1>Top Boy - Saison 1</h1>
<div class="facts"><span class="certification">-16</span> - <span class="release">2019 -</span> <span class="genres">Crime, Drame</span></div>
<ul><li><span>Réalisateur:</span> Ronan Bennett</li></ul>
</body></html>`;
const verifier = id => createIdentityVerifier({ apiUrl: 'https://tmdb.test', apiKey: 'k', type: 'tv',
  details: shows[id], seasonData: { air_date: shows[id].first_air_date } });

test("l'année FStream est lue dans la ligne de faits sous le titre", () => {
  assert.equal(parseSourceIdentity(page).year, 2019);
});

test('la fiche de la suite de 2019 est refusée pour la série de 2011', async () => {
  const result = await verifier(41889).verify(parseSourceIdentity(page), { season: 1 });
  assert.equal(result.accepted, false);
  assert.equal(result.reason, 'homonym_year');
  assert.deepEqual(result.homonyms, [93544]);
});

test('la même fiche reste acceptée pour la série de 2019', async () => {
  const result = await verifier(93544).verify(parseSourceIdentity(page), { season: 1 });
  assert.equal(result.accepted, true);
});

test('sans homonyme cette année-là, acteurs et créateur suffisent toujours', async () => {
  const withoutYear = parseSourceIdentity(page.replace('2019 -', '2015 -'));
  const result = await verifier(41889).verify(withoutYear, { season: 1 });
  assert.equal(result.accepted, true);
  assert.equal(result.reason, 'corroborated_metadata');
});
