const { TABLE_OPTIONS, column: c } = require('./helpers');
// « Moments les plus vus » du lecteur : une ligne par film ou par épisode, et
// un compteur par centième de la durée (b00 = le début, b99 = la fin).
// season/episode valent 0/0 pour un film. Aucun compte ni profil ici : seuls
// des totaux anonymes sont gardés.
const HEAT_BUCKET_COUNT = 100;
const bucketColumns = Array.from({ length: HEAT_BUCKET_COUNT }, (_, index) => `b${String(index).padStart(2, '0')}`);
const watchHeatTables = [
  {
    name: 'watch_heat',
    group: 'watchHeat',
    wrapped: false,
    columns: [
      c('content_type', "ENUM('movie','tv','anime') NOT NULL", 'enum', false),
      c('tmdb_id', 'INT NOT NULL', 'int', false),
      c('season', 'SMALLINT NOT NULL DEFAULT 0', 'smallint', false, '0'),
      c('episode', 'SMALLINT NOT NULL DEFAULT 0', 'smallint', false, '0'),
      ...bucketColumns.map((name) => c(name, 'INT NOT NULL DEFAULT 0', 'int', false, '0')),
    ],
    primaryKey: ['content_type', 'tmdb_id', 'season', 'episode'],
    indexes: [],
    foreignKeys: [],
    options: TABLE_OPTIONS,
  },
];
module.exports = { watchHeatTables, HEAT_BUCKET_COUNT, bucketColumns };
