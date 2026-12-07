// Catalogue inventé, au format des détails TMDB. Mêmes titres, mêmes liens et
// mêmes identifiants à chaque lancement (graine fixe) ; seules les dates suivent
// le jour courant, pour que « à venir » et « en cours » gardent un sens.

const SEED = 20261207;
const DAY_MS = 86_400_000;

const MOVIE_GENRES = [
  [28, 'Action'], [12, 'Aventure'], [16, 'Animation'], [35, 'Comédie'], [80, 'Crime'],
  [99, 'Documentaire'], [18, 'Drame'], [10751, 'Familial'], [14, 'Fantastique'],
  [36, 'Histoire'], [27, 'Horreur'], [10402, 'Musique'], [9648, 'Mystère'],
  [10749, 'Romance'], [878, 'Science-Fiction'], [53, 'Thriller'], [10752, 'Guerre'],
  [37, 'Western'],
].map(([id, name]) => ({ id, name }));

const TV_GENRES = [
  [10759, 'Action & Adventure'], [16, 'Animation'], [35, 'Comédie'], [80, 'Crime'],
  [99, 'Documentaire'], [18, 'Drame'], [10751, 'Familial'], [10762, 'Kids'],
  [9648, 'Mystère'], [10765, 'Science-Fiction & Fantastique'], [10768, 'War & Politics'],
  [37, 'Western'],
].map(([id, name]) => ({ id, name }));

const MOVIE_HEADS = [
  'Le Phare', 'La Rivière', 'L’Été', 'Les Ombres', 'Le Dernier Train', 'La Mémoire',
  'Le Silence', 'La Nuit', 'Les Lumières', 'Le Royaume', 'La Frontière', 'L’Horizon',
  'Le Secret', 'La Forêt', 'Les Gardiens', 'Le Voyage', 'La Promesse', 'Le Rivage',
  'La Tempête', 'Les Racines',
];
const MOVIE_TAILS = [
  'du Nord', 'de minuit', 'des Anciens', 'sans retour', 'de verre', 'des étoiles',
  'du silence', 'de l’Est', 'en hiver', 'des oubliés', 'd’argent', 'du bout du monde',
];
const SHOW_HEADS = [
  'Les Chroniques de', 'Brigade', 'Mission', 'Les Héritiers de', 'Hôpital', 'Lycée',
  'Le Clan', 'Les Mystères de',
];
const PLACES = [
  'Montval', 'Saint-Aubin', 'Rivière-Noire', 'Port-Été', 'Valcourt', 'Haute-Lande',
  'Bellerive', 'Les Cimes', 'Kerlan', 'Sombreval', 'Mirabel',
];
const FIRST_NAMES = [
  'Camille', 'Lucas', 'Inès', 'Hugo', 'Léa', 'Nathan', 'Chloé', 'Mehdi', 'Sarah',
  'Thomas', 'Manon', 'Yanis', 'Jade', 'Louis', 'Emma',
];
const LAST_NAMES = [
  'Moreau', 'Laurent', 'Benali', 'Fontaine', 'Garnier', 'Rousseau', 'Diallo', 'Mercier',
  'Lefèvre', 'Martin', 'Nguyen', 'Bonnet',
];
const SUBJECTS = [
  'Une jeune pilote', 'Un ancien policier', 'Deux sœurs', 'Un professeur solitaire',
  'Une bande d’amis', 'Une journaliste obstinée', 'Un médecin de campagne', 'Une détective',
];
const VERBS = ['découvre', 'traque', 'protège', 'fuit', 'enquête sur', 'tente de retrouver'];
const OBJECTS = [
  'un secret enfoui depuis vingt ans', 'la vérité sur sa famille', 'un trésor oublié',
  'un mystérieux disparu', 'le dernier témoin d’un crime', 'une ville au bord du chaos',
];
const ENDINGS = [
  'Rien ne se passera comme prévu.', 'Le temps est compté.', 'Chaque choix aura un prix.',
  'Personne n’en sortira indemne.',
];
const TAGLINES = [
  'Certaines portes ne devraient jamais s’ouvrir.', 'Tout commence la nuit.',
  'La vérité a un prix.', 'Il n’est jamais trop tard.',
];
const COLLECTION_NAMES = [
  'Trilogie du Phare', 'Saga des Gardiens', 'Cycle de l’Horizon',
  'Trilogie de la Tempête', 'Saga du Royaume', 'Cycle des Racines',
];
const CHARACTERS = ['Alex', 'Marion', 'Le commissaire', 'Jeanne', 'Victor', 'Nora', 'Paul', 'Élise'];

const FRANCE = [{ iso_3166_1: 'FR', name: 'France' }];
const FRENCH = [{ iso_639_1: 'fr', name: 'Français', english_name: 'French' }];

function mulberry32(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createRandom(seed) {
  const next = mulberry32(seed);
  const int = (min, max) => min + Math.floor(next() * (max - min + 1));
  const pick = (list) => list[Math.floor(next() * list.length)];
  const shuffle = (list) => {
    const copy = [...list];
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(next() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  };
  const sample = (list, count) => shuffle(list).slice(0, count);
  return { next, int, pick, shuffle, sample };
}

const combine = (heads, tails, join = ' ') => heads.flatMap((h) => tails.map((t) => `${h}${join}${t}`));

function companies(random) {
  const id = random.int(5001, 5012);
  return [{ id, name: `Studio ${PLACES[id % PLACES.length]}`, logo_path: null, origin_country: 'FR' }];
}

function castFor(random, actors, count) {
  return random.sample(actors, count).map((person, order) => ({
    adult: false,
    gender: person.gender,
    id: person.id,
    known_for_department: 'Acting',
    name: person.name,
    original_name: person.name,
    popularity: person.popularity,
    profile_path: person.profile_path,
    character: random.pick(CHARACTERS),
    credit_id: `mock-${person.id}-${order}`,
    order,
  }));
}

function directorFor(random, directors) {
  const person = random.pick(directors);
  return {
    adult: false,
    gender: person.gender,
    id: person.id,
    known_for_department: 'Directing',
    name: person.name,
    original_name: person.name,
    popularity: person.popularity,
    profile_path: person.profile_path,
    credit_id: `mock-${person.id}-dir`,
    department: 'Directing',
    job: 'Director',
  };
}

function withoutCredits(episode) {
  if (!episode) return null;
  const { crew: _crew, guest_stars: _guests, ...rest } = episode;
  return rest;
}

export function createCatalog(today) {
  const random = createRandom(SEED);
  const base = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const date = (days) => new Date(base + days * DAY_MS).toISOString().slice(0, 10);
  const overview = () =>
    `${random.pick(SUBJECTS)} ${random.pick(VERBS)} ${random.pick(OBJECTS)}. ${random.pick(ENDINGS)}`;
  const rating = () => random.int(50, 89) / 10;

  const people = random.sample(combine(FIRST_NAMES, LAST_NAMES), 60).map((name, index) => {
    const id = 3001 + index;
    return {
      adult: false,
      also_known_as: [],
      biography: `${name} est une figure du cinéma fictif. ${random.pick(ENDINGS)}`,
      birthday: date(-random.int(20, 70) * 365),
      deathday: null,
      gender: index % 2 ? 2 : 1,
      homepage: null,
      id,
      imdb_id: null,
      known_for_department: index >= 50 ? 'Directing' : 'Acting',
      name,
      place_of_birth: `${random.pick(PLACES)}, France`,
      popularity: random.int(5, 90),
      profile_path: `/profile-p${id}.svg`,
    };
  });

  const actors = people.filter((p) => p.known_for_department === 'Acting');
  const directors = people.filter((p) => p.known_for_department === 'Directing');

  const movies = random.sample(combine(MOVIE_HEADS, MOVIE_TAILS), 120).map((title, index) => {
    const id = 1001 + index;
    // 1 film sur 10 sort bientôt, 1 sur 10 vient de sortir, les autres sont plus anciens.
    const kind = index % 10;
    const releaseOffset = kind === 9 ? random.int(7, 180) : kind === 8 ? -random.int(5, 50) : -random.int(60, 30 * 365);
    const genres = random.sample(MOVIE_GENRES, random.int(1, 3));
    return {
      adult: false,
      backdrop_path: `/backdrop-m${id}.svg`,
      belongs_to_collection: null,
      budget: random.int(1, 90) * 1_000_000,
      genre_ids: genres.map((g) => g.id),
      genres,
      homepage: '',
      id,
      imdb_id: null,
      origin_country: ['FR'],
      original_language: 'fr',
      original_title: title,
      overview: overview(),
      popularity: random.int(10, 2000) / 10,
      poster_path: `/poster-m${id}.svg`,
      production_companies: companies(random),
      production_countries: FRANCE,
      release_date: date(releaseOffset),
      revenue: kind === 9 ? 0 : random.int(1, 300) * 1_000_000,
      runtime: random.int(85, 160),
      spoken_languages: FRENCH,
      status: kind === 9 ? 'Post Production' : 'Released',
      tagline: random.pick(TAGLINES),
      title,
      video: false,
      vote_average: kind === 9 ? 0 : rating(),
      vote_count: kind === 9 ? 0 : random.int(50, 20_000),
      credits: { cast: castFor(random, actors, 8), crew: [directorFor(random, directors)] },
    };
  });

  const collections = COLLECTION_NAMES.map((name, index) => {
    const id = 4001 + index;
    const summary = { id, name, poster_path: `/poster-c${id}.svg`, backdrop_path: `/backdrop-c${id}.svg` };
    const parts = [0, 7, 14].map((offset) => movies[index * 20 + offset]);
    for (const movie of parts) movie.belongs_to_collection = summary;
    return { ...summary, overview: `Les films de la ${name.toLowerCase()}.`, parts };
  });

  const shows = random.sample(combine(SHOW_HEADS, PLACES), 80).map((name, index) => {
    const id = 2001 + index;
    const seasonCount = random.int(1, 4);
    // 1 série sur 5 est en cours : les deux derniers épisodes sortent après aujourd’hui.
    // Les autres sont terminées depuis au moins un an.
    const ongoing = index % 5 === 0;
    const genres = random.sample(TV_GENRES, random.int(1, 3));
    const runtime = random.int(25, 60);
    const counts = Array.from({ length: seasonCount }, () => random.int(6, 10));
    const firstEpisodeDay = ongoing
      ? 3 - 7 * (counts[seasonCount - 1] - 2) - 365 * (seasonCount - 1)
      : -random.int(seasonCount + 1, 15) * 365;
    const seasons = counts.map((count, s) => {
      const seasonNumber = s + 1;
      const start = firstEpisodeDay + 365 * s;
      const episodes = Array.from({ length: count }, (_, e) => ({
        air_date: date(start + 7 * e),
        episode_number: e + 1,
        episode_type: e === count - 1 ? 'finale' : 'standard',
        id: id * 1000 + seasonNumber * 100 + e + 1,
        name: `Épisode ${e + 1}`,
        overview: overview(),
        production_code: '',
        runtime,
        season_number: seasonNumber,
        show_id: id,
        still_path: `/still-t${id}s${seasonNumber}e${e + 1}.svg`,
        vote_average: rating(),
        vote_count: random.int(5, 500),
        crew: [],
        guest_stars: [],
      }));
      return {
        air_date: episodes[0].air_date,
        episode_count: count,
        id: id * 100 + seasonNumber,
        name: `Saison ${seasonNumber}`,
        overview: overview(),
        poster_path: `/poster-t${id}s${seasonNumber}.svg`,
        season_number: seasonNumber,
        vote_average: rating(),
        episodes,
      };
    });
    const allEpisodes = seasons.flatMap((s) => s.episodes);
    const todayIso = date(0);
    const aired = allEpisodes.filter((e) => e.air_date <= todayIso);
    const upcoming = allEpisodes.find((e) => e.air_date > todayIso) ?? null;
    const creator = directorFor(random, directors);
    return {
      adult: false,
      backdrop_path: `/backdrop-t${id}.svg`,
      created_by: [{
        id: creator.id,
        name: creator.name,
        profile_path: creator.profile_path,
        gender: creator.gender,
        credit_id: `mock-${creator.id}-creator`,
      }],
      episode_run_time: [runtime],
      first_air_date: seasons[0].air_date,
      genre_ids: genres.map((g) => g.id),
      genres,
      homepage: '',
      id,
      in_production: ongoing,
      languages: ['fr'],
      last_air_date: aired.at(-1)?.air_date ?? null,
      last_episode_to_air: withoutCredits(aired.at(-1)),
      name,
      networks: [{ id: 6001, name: 'Canal Fictif', logo_path: null, origin_country: 'FR' }],
      next_episode_to_air: withoutCredits(upcoming),
      number_of_episodes: allEpisodes.length,
      number_of_seasons: seasonCount,
      origin_country: ['FR'],
      original_language: 'fr',
      original_name: name,
      overview: overview(),
      popularity: random.int(10, 2000) / 10,
      poster_path: `/poster-t${id}.svg`,
      production_companies: companies(random),
      production_countries: FRANCE,
      seasons,
      spoken_languages: FRENCH,
      status: ongoing ? 'Returning Series' : 'Ended',
      tagline: random.pick(TAGLINES),
      type: 'Scripted',
      vote_average: rating(),
      vote_count: random.int(50, 8000),
      credits: { cast: castFor(random, actors, 8), crew: [] },
    };
  });

  return { today: date(0), movies, shows, people, collections, genres: { movie: MOVIE_GENRES, tv: TV_GENRES } };
}

let cached;
export function getCatalog() {
  cached ??= createCatalog(new Date());
  return cached;
}

export function imageLabel(key) {
  const catalog = getCatalog();
  const byId = (list, id) => list.find((item) => item.id === Number(id));
  let match;
  if ((match = /^m(\d+)$/.exec(key))) return byId(catalog.movies, match[1])?.title ?? null;
  if ((match = /^t(\d+)$/.exec(key))) return byId(catalog.shows, match[1])?.name ?? null;
  if ((match = /^t(\d+)s(\d+)$/.exec(key))) {
    const show = byId(catalog.shows, match[1]);
    return show ? `${show.name} — Saison ${Number(match[2])}` : null;
  }
  if ((match = /^t(\d+)s(\d+)e(\d+)$/.exec(key))) return `S${Number(match[2])} · E${Number(match[3])}`;
  if ((match = /^p(\d+)$/.exec(key))) return byId(catalog.people, match[1])?.name ?? null;
  if ((match = /^c(\d+)$/.exec(key))) return byId(catalog.collections, match[1])?.name ?? null;
  return null;
}
