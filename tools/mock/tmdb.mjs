// Réponses au format de l'API TMDB v3, tirées du catalogue inventé. Seules les
// routes utiles à la navigation existent ; les autres répondent 404 comme TMDB.
import { getCatalog } from './catalog.mjs';

const PAGE_SIZE = 20;
const DAY_MS = 86_400_000;
const NOT_FOUND = {
  status: 404,
  body: { success: false, status_code: 34, status_message: 'The resource you requested could not be found.' },
};
// Route que ce service ne connaît pas (à distinguer d'un identifiant absent, que
// TMDB signale aussi par un 404) : le serveur la note pour qu'on la simule.
const UNKNOWN_ROUTE = { ...NOT_FOUND, unknownRoute: true };
const ok = (body) => ({ status: 200, body });

// Identifiants TMDB réels écrits en dur dans le site (src/pages/Home.tsx :
// sélection de l'équipe, sagas). Ils reçoivent un élément inventé, sous leur
// propre identifiant, pour que ces rangées de l'accueil s'affichent.
const TV_ALIASES = new Map([[108545, 2001]]);

function findShow(catalog, id) {
  const show = catalog.shows.find((s) => s.id === id);
  if (show) return show;
  const target = catalog.shows.find((s) => s.id === TV_ALIASES.get(id));
  return target && { ...target, id };
}

function findCollection(catalog, id) {
  const own = catalog.collections.find((c) => c.id === id);
  return own ?? { ...catalog.collections[id % catalog.collections.length], id };
}

const normalize = (text) =>
  String(text ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();

function hash(text) {
  let h = 0x811c9dc5;
  for (const char of text) h = Math.imul(h ^ char.charCodeAt(0), 0x01000193);
  return h >>> 0;
}

// Ordre stable propre à chaque liste, pour que deux rangées ne se ressemblent pas.
const shuffled = (items, key) => [...items].sort((a, b) => hash(`${key}:${a.id}`) - hash(`${key}:${b.id}`));
const by = (field) => (a, b) => (b[field] > a[field] ? 1 : b[field] < a[field] ? -1 : 0);
const shiftDate = (iso, days) => new Date(Date.parse(iso) + days * DAY_MS).toISOString().slice(0, 10);

function paginate(items, params, extra = {}) {
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);
  return ok({
    ...extra,
    page,
    results: items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    total_pages: Math.max(1, Math.ceil(items.length / PAGE_SIZE)),
    total_results: items.length,
  });
}

const movieItem = (m) => ({
  adult: false, backdrop_path: m.backdrop_path, genre_ids: m.genre_ids, id: m.id, media_type: 'movie',
  original_language: m.original_language, original_title: m.original_title, overview: m.overview,
  popularity: m.popularity, poster_path: m.poster_path, release_date: m.release_date, title: m.title,
  video: false, vote_average: m.vote_average, vote_count: m.vote_count,
});

const showItem = (s) => ({
  adult: false, backdrop_path: s.backdrop_path, first_air_date: s.first_air_date, genre_ids: s.genre_ids,
  id: s.id, media_type: 'tv', name: s.name, origin_country: s.origin_country,
  original_language: s.original_language, original_name: s.original_name, overview: s.overview,
  popularity: s.popularity, poster_path: s.poster_path, vote_average: s.vote_average, vote_count: s.vote_count,
});

const personItem = (p) => ({
  adult: false, gender: p.gender, id: p.id, known_for: [], known_for_department: p.known_for_department,
  media_type: 'person', name: p.name, original_name: p.name, popularity: p.popularity, profile_path: p.profile_path,
});

const collectionItem = (c) => ({
  adult: false, backdrop_path: c.backdrop_path, id: c.id, media_type: 'collection', name: c.name,
  original_name: c.name, overview: c.overview, poster_path: c.poster_path,
});

function related(media, pool, toItem, key) {
  const others = pool.filter((o) => o.id !== media.id);
  const shares = (o) => o.genre_ids.some((g) => media.genre_ids.includes(g));
  return [...shuffled(others.filter(shares), key), ...shuffled(others.filter((o) => !shares(o)), key)].map(toItem);
}

const externalIds = (id) => ({ id, imdb_id: null, wikidata_id: null, facebook_id: null, instagram_id: null, twitter_id: null });

function images(media) {
  const image = (file_path, width, height) => ({
    aspect_ratio: width / height, file_path, height, iso_639_1: null, vote_average: 5, vote_count: 1, width,
  });
  return {
    id: media.id,
    backdrops: media.backdrop_path ? [image(media.backdrop_path, 1280, 720)] : [],
    logos: [],
    posters: media.poster_path ? [image(media.poster_path, 500, 750)] : [],
  };
}

function commonResources(media) {
  return {
    external_ids: () => externalIds(media.id),
    images: () => images(media),
    reviews: () => ({ id: media.id, page: 1, results: [], total_pages: 1, total_results: 0 }),
    translations: () => ({ id: media.id, translations: [] }),
    videos: () => ({ id: media.id, results: [] }),
    'watch/providers': () => ({ id: media.id, results: {} }),
  };
}

function movieResources(movie, catalog, params) {
  const list = (key) => () => paginate(related(movie, catalog.movies, movieItem, `${key}-${movie.id}`), params).body;
  return {
    ...commonResources(movie),
    credits: () => ({ id: movie.id, ...movie.credits }),
    keywords: () => ({ id: movie.id, keywords: [] }),
    recommendations: list('recommendations'),
    similar: list('similar'),
    release_dates: () => ({
      id: movie.id,
      results: [{
        iso_3166_1: 'FR',
        release_dates: [{ certification: '', descriptors: [], iso_639_1: '', note: '', release_date: `${movie.release_date}T00:00:00.000Z`, type: 3 }],
      }],
    }),
  };
}

function showResources(show, catalog, params) {
  const list = (key) => () => paginate(related(show, catalog.shows, showItem, `${key}-${show.id}`), params).body;
  return {
    ...commonResources(show),
    credits: () => ({ id: show.id, ...show.credits }),
    aggregate_credits: () => ({
      id: show.id,
      cast: show.credits.cast.map(({ character, credit_id, ...person }) => ({
        ...person,
        roles: [{ credit_id, character, episode_count: show.number_of_episodes }],
        total_episode_count: show.number_of_episodes,
      })),
      crew: [],
    }),
    content_ratings: () => ({ id: show.id, results: [{ descriptors: [], iso_3166_1: 'FR', rating: '10' }] }),
    keywords: () => ({ id: show.id, results: [] }),
    recommendations: list('recommendations'),
    similar: list('similar'),
  };
}

function personResources(person, catalog) {
  const credits = (pool, toItem) => ({
    cast: pool.flatMap((media) =>
      media.credits.cast.filter((c) => c.id === person.id)
        .map((c) => ({ ...toItem(media), character: c.character, credit_id: c.credit_id, order: c.order }))),
    crew: pool.flatMap((media) =>
      media.credits.crew.filter((c) => c.id === person.id)
        .map((c) => ({ ...toItem(media), credit_id: c.credit_id, department: c.department, job: c.job }))),
  });
  const movies = () => credits(catalog.movies, movieItem);
  const shows = () => credits(catalog.shows, showItem);
  return {
    combined_credits: () => {
      const m = movies();
      const s = shows();
      return { id: person.id, cast: [...m.cast, ...s.cast], crew: [...m.crew, ...s.crew] };
    },
    movie_credits: () => ({ id: person.id, ...movies() }),
    tv_credits: () => ({ id: person.id, ...shows() }),
    external_ids: () => externalIds(person.id),
    images: () => ({ id: person.id, profiles: [{ aspect_ratio: 2 / 3, file_path: person.profile_path, height: 750, width: 500 }] }),
    translations: () => ({ id: person.id, translations: [] }),
  };
}

function withAppended(details, resources, params) {
  const keys = (params.get('append_to_response') ?? '').split(',').map((k) => k.trim());
  const appended = Object.fromEntries(keys.filter((k) => Object.hasOwn(resources, k)).map((k) => [k, resources[k]()]));
  return ok({ ...details, ...appended });
}

function mediaRoute(type, id, sub, params, catalog) {
  const entries = {
    movie: [() => catalog.movies.find((m) => m.id === id), movieResources, ({ credits: _c, ...rest }) => rest],
    tv: [() => findShow(catalog, id), showResources, ({ credits: _c, seasons, ...rest }) => ({
      ...rest,
      seasons: seasons.map(({ episodes: _e, ...season }) => season),
    })],
    person: [() => catalog.people.find((p) => p.id === id), personResources, (person) => person],
  };
  const [find, resourcesFor, details] = entries[type];
  const media = find();
  if (!media) return NOT_FOUND;
  const resources = resourcesFor(media, catalog, params);
  if (!sub) return withAppended(details(media), resources, params);
  return Object.hasOwn(resources, sub) ? ok(resources[sub]()) : UNKNOWN_ROUTE;
}

function seasonRoute(showId, seasonNumber, episodeNumber, sub, catalog) {
  const season = findShow(catalog, showId)?.seasons.find((s) => s.season_number === seasonNumber);
  if (!season) return NOT_FOUND;
  if (sub) return sub === 'videos' ? ok({ id: season.id, results: [] }) : UNKNOWN_ROUTE;
  if (episodeNumber === undefined) return ok({ _id: String(season.id), ...season });
  const episode = season.episodes.find((e) => e.episode_number === episodeNumber);
  return episode ? ok(episode) : NOT_FOUND;
}

// Fenêtres de dates (en jours autour d'aujourd'hui) annoncées par TMDB dans `dates`.
const DATE_WINDOWS = { upcoming: [0, 180], now_playing: [-60, 0] };

function movieList(name, catalog, params) {
  const today = catalog.today;
  const lists = {
    popular: () => [...catalog.movies].sort(by('popularity')),
    top_rated: () => catalog.movies.filter((m) => m.vote_count > 0).sort(by('vote_average')),
    upcoming: () => shuffled(catalog.movies.filter((m) => m.release_date > today), 'upcoming'),
    now_playing: () => shuffled(catalog.movies.filter((m) => m.release_date <= today && m.release_date >= shiftDate(today, -60)), 'now_playing'),
  };
  const range = DATE_WINDOWS[name];
  const extra = range ? { dates: { minimum: shiftDate(today, range[0]), maximum: shiftDate(today, range[1]) } } : {};
  return paginate(lists[name]().map(movieItem), params, extra);
}

function tvList(name, catalog, params) {
  const lists = {
    popular: () => [...catalog.shows].sort(by('popularity')),
    top_rated: () => [...catalog.shows].sort(by('vote_average')),
    on_the_air: () => shuffled(catalog.shows.filter((s) => s.next_episode_to_air), 'on_the_air'),
    airing_today: () => catalog.shows.filter((s) =>
      s.seasons.some((season) => season.episodes.some((e) => e.air_date === catalog.today))),
  };
  return paginate(lists[name]().map(showItem), params);
}

function discoverOrder(sortBy, dateField) {
  if (sortBy.startsWith('vote_average')) return by('vote_average');
  if (sortBy.includes('date')) return by(dateField);
  return by('popularity');
}

function discover(type, catalog, params) {
  const pool = type === 'movie' ? catalog.movies : catalog.shows;
  const genres = params.get('with_genres') ?? '';
  const anyOf = genres.includes('|');
  const wanted = genres.split(/[,|]/).filter(Boolean).map(Number);
  const matches = (media) => wanted.length === 0
    || (anyOf ? wanted.some((g) => media.genre_ids.includes(g)) : wanted.every((g) => media.genre_ids.includes(g)));
  const order = discoverOrder(params.get('sort_by') ?? '', type === 'movie' ? 'release_date' : 'first_air_date');
  const items = pool.filter(matches).sort(order);
  return paginate(items.map(type === 'movie' ? movieItem : showItem), params);
}

function search(kind, catalog, params) {
  const query = normalize(params.get('query'));
  const found = (pool, field, toItem) =>
    query ? pool.filter((item) => normalize(item[field]).includes(query)).map(toItem) : [];
  const sources = {
    movie: () => found(catalog.movies, 'title', movieItem),
    tv: () => found(catalog.shows, 'name', showItem),
    person: () => found(catalog.people, 'name', personItem),
    collection: () => found(catalog.collections, 'name', collectionItem),
  };
  const results = kind === 'multi'
    ? [...sources.movie(), ...sources.tv(), ...sources.person()].sort(by('popularity'))
    : sources[kind]();
  return paginate(results, params);
}

const CONFIGURATION = {
  change_keys: [],
  images: {
    base_url: '/__mock/img/t/p/',
    secure_base_url: '/__mock/img/t/p/',
    backdrop_sizes: ['w300', 'w780', 'w1280', 'original'],
    logo_sizes: ['w92', 'w185', 'w500', 'original'],
    poster_sizes: ['w92', 'w154', 'w185', 'w342', 'w500', 'w780', 'original'],
    profile_sizes: ['w45', 'w185', 'h632', 'original'],
    still_sizes: ['w92', 'w185', 'w300', 'original'],
  },
};

const ROUTES = [
  [/^\/3\/tv\/(\d+)\/season\/(\d+)(?:\/episode\/(\d+))?(?:\/([a-z_]+))?$/, (m, _p, c) =>
    seasonRoute(Number(m[1]), Number(m[2]), m[3] === undefined ? undefined : Number(m[3]), m[4], c)],
  [/^\/3\/watch\/providers\/(movie|tv)$/, () => ok({ results: [] })],
  [/^\/3\/trending\/(all|movie|tv|person)\/(day|week)$/, (m, p, c) => {
    const pools = {
      all: () => [...c.movies.map(movieItem), ...c.shows.map(showItem)],
      movie: () => c.movies.map(movieItem),
      tv: () => c.shows.map(showItem),
      person: () => c.people.map(personItem),
    };
    return paginate(shuffled(pools[m[1]](), `trending-${m[1]}-${m[2]}`), p);
  }],
  [/^\/3\/movie\/(popular|top_rated|upcoming|now_playing)$/, (m, p, c) => movieList(m[1], c, p)],
  [/^\/3\/tv\/(popular|top_rated|on_the_air|airing_today)$/, (m, p, c) => tvList(m[1], c, p)],
  [/^\/3\/discover\/(movie|tv)$/, (m, p, c) => discover(m[1], c, p)],
  [/^\/3\/search\/(multi|movie|tv|person|collection)$/, (m, p, c) => search(m[1], c, p)],
  [/^\/3\/genre\/(movie|tv)\/list$/, (m, _p, c) => ok({ genres: c.genres[m[1]] })],
  [/^\/3\/configuration$/, () => ok(CONFIGURATION)],
  [/^\/3\/collection\/(\d+)$/, (m, _p, c) => {
    const collection = findCollection(c, Number(m[1]));
    return ok({ ...collection, parts: collection.parts.map(movieItem) });
  }],
  [/^\/3\/(movie|tv|person)\/(\d+)(?:\/(.+))?$/, (m, p, c) => mediaRoute(m[1], Number(m[2]), m[3], p, c)],
];

export function handleTmdb(pathname, params, catalog = getCatalog()) {
  for (const [pattern, handler] of ROUTES) {
    const match = pattern.exec(pathname);
    if (match) return handler(match, params, catalog);
  }
  return UNKNOWN_ROUTE;
}
