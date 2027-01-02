const { test } = require('node:test');
const assert = require('node:assert/strict');
const { GENRE_NAMES, genreName } = require('../genreNames');
const { genres } = require('../../../../tests/fixtures/genres.json');

test('le serveur porte les noms communs à toutes les plateformes', () => {
    assert.deepEqual(GENRE_NAMES, Object.fromEntries(genres.map((genre) => [genre.id, genre.fr])));
});

test('le nom vient de l\'identifiant ; un genre inconnu ou déjà en texte garde le sien', () => {
    assert.equal(genreName({ id: 80, name: 'Crime' }), 'Policier');
    assert.equal(genreName({ id: 10751, name: 'Familial' }), 'Famille');
    assert.equal(genreName({ id: 1, name: 'Inédit' }), 'Inédit');
    assert.equal(genreName('Drame'), 'Drame');
});
