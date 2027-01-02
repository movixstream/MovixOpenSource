import type { TFunction } from 'i18next';
import type { WrappedData, WrappedSlide, WrappedTopContent } from '@/services/wrappedService';
import { genreName as displayedGenre } from '../utils/genreNames.ts';
import { WRAPPED_GENRE_IDS } from '../utils/wrappedStory.ts';

/** Répartit des minutes entières en conservant exactement le total. */
function distribute(total: number, weights: number[]): number[] {
    const sum = weights.reduce((a, b) => a + b, 0);
    let remaining = total;
    return weights.map((weight, index) => {
        const value = index === weights.length - 1 ? remaining : Math.floor(total * weight / sum);
        remaining -= value;
        return value;
    });
}

/** Un titre d'un profil d'essai. Les vrais chemins d'affiche TMDB : sans eux, le film de fin refuse de se préparer. */
interface TestTitle {
    /** Le titre, ou un titre par langue (`fr`, puis `en` pour toutes les autres). */
    title: string | { fr: string; en: string };
    type: 'movie' | 'tv' | 'anime';
    tmdbId: number;
    year: number;
    poster: string;
    backdrop: string;
    vote: number;
    /** Clés de `WRAPPED_GENRE_IDS`. */
    genres: string[];
    minutes: number;
    /** Poids de chaque mois dans la course (douze nombres). */
    race: number[];
}

/** Un autre titre de l'année, hors du top : seulement son affiche passe, dans le défilé de l'ouverture. */
interface TestOtherTitle {
    title: string | { fr: string; en: string };
    type: 'movie' | 'tv' | 'anime';
    tmdbId: number;
    poster: string;
}

/** Un spectateur d'essai : tout ce qui change d'un profil à l'autre. */
interface TestProfile {
    persona: string;
    /** Minutes regardées chaque mois, de janvier à décembre. */
    monthly: number[];
    titles: TestTitle[];
    /** Les autres titres de l'année (vraies affiches TMDB), pour varier le défilé d'affiches de l'ouverture. */
    others: TestOtherTitle[];
    /** Clé de genre et part en pour cent, le plus regardé d'abord. */
    genres: [string, number][];
    uniqueTitles: number;
    /** Parts en pour cent des films, des séries et des animes. */
    types: [number, number, number];
    /** Poids de chaque heure de la journée, de 0 h à 23 h. */
    hours: number[];
    peakHour: number;
    /** Poids de chaque jour, du dimanche au samedi. */
    weekday: number[];
    /** Premier et dernier visionnage : rang du titre dans `titles`, jour (MM-JJTHH:MM). */
    first: { title: number; at: string };
    last: { title: number; at: string };
    /** Le jour record (MM-JJ) et ses minutes. */
    record: { day: string; minutes: number };
    rewatch: { title: number; count: number };
    watchAge: number;
    activeDays: number;
    streak: number;
    percentile: number;
    eras: { from: number; to: number; genre: string; share: number; coverage: number; title: number }[];
    /** Rangs des titres vainqueurs de chaque format (film, série, anime : ceux qui existent). */
    winners: number[];
    pages: [string, number][];
    /** La vie dans les commentaires ; `null` : il n'a jamais commenté. */
    community: {
        posted: number;
        replies: number;
        discussed: number;
        /** Le commentaire mis en avant ; `null` : celui de la démo (`wrappedMotion.demoComment`). */
        text: { fr: string; en: string } | null;
        title: number;
        month: number;
        day: number;
        reactions: number;
        repliesTo: number;
        contributions: number[];
    } | null;
}

/** Le profil d'origine des données d'essai : un touche-à-tout, 280 heures. */
const OMNIVORE: TestProfile = {
    persona: 'omnivore',
    monthly: [1295, 1128, 1624, 1876, 1512, 2077, 2318, 1789, 1486, 1935, 2542, 2828],
    titles: [
        { title: 'The Bear', type: 'tv', tmdbId: 136315, year: 2022, poster: '/iaJfffjCqXATU5msr4PAgOWLMl4.jpg', backdrop: '/aJtG4txtmiRHwAAqENQHZvBs6kY.jpg', vote: 8.1, genres: ['drama', 'comedy'], minutes: 2280, race: [0, 0, 0, 0, 0, 1, 2, 2, 4, 5, 7, 9] },
        { title: 'Frieren', type: 'anime', tmdbId: 209867, year: 2023, poster: '/j8K7vgF3Kp5T6EwJvez9B4it6CB.jpg', backdrop: '/rBOnrVlck7BIlGeWVlzYiZeg4l2.jpg', vote: 8.8, genres: ['animation', 'drama', 'actionAdventure', 'scifiFantasy'], minutes: 1232, race: [0, 2, 4, 6, 7, 5, 4, 2, 0, 0, 0, 0] },
        { title: { fr: 'Dune : Deuxième partie', en: 'Dune: Part Two' }, type: 'movie', tmdbId: 693134, year: 2024, poster: '/iRNbRAIGQQr5diGnjpwJFm0dgt4.jpg', backdrop: '/eZ239CUp1d6OryZEBPnO2n87gMG.jpg', vote: 8.1, genres: ['scifi', 'adventure'], minutes: 824, race: [8, 7, 6, 5, 4, 3, 2, 1, 0, 0, 0, 0] },
        { title: 'Inception', type: 'movie', tmdbId: 27205, year: 2010, poster: '/aej3LRUga5rhgkmRP6XMFw3ejbl.jpg', backdrop: '/8ZTVqvKDQ8emSGUEMjsS4yHAwrp.jpg', vote: 8.4, genres: ['action', 'scifi', 'adventure'], minutes: 612, race: [2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2] },
        { title: 'Whiplash', type: 'movie', tmdbId: 244786, year: 2014, poster: '/3XriEpTdnplQRzyphAC0cu3emns.jpg', backdrop: '/fRGxZuo7jJUWQsVg9PREb98Aclp.jpg', vote: 8.4, genres: ['drama', 'music', 'thriller'], minutes: 543, race: [0, 0, 1, 1, 1, 1, 1, 2, 2, 3, 3, 3] },
    ],
    others: [
        { title: 'Succession', type: 'tv', tmdbId: 76331, poster: '/z0XiwdrCQ9yVIr4O0pxzaAYRxdW.jpg' },
        { title: 'Arcane', type: 'tv', tmdbId: 94605, poster: '/ypS7R36Vjcn51zZsXsta5onnaCo.jpg' },
        { title: 'Shōgun', type: 'tv', tmdbId: 126308, poster: '/7O4iVfOMQmdCSxhOg1WnzG1AgYT.jpg' },
        { title: 'The Last of Us', type: 'tv', tmdbId: 100088, poster: '/4pMd9VAdqm96KA2W4X8yetgc7EF.jpg' },
        { title: { fr: 'Spider-Man : Across the Spider-Verse', en: 'Spider-Man: Across the Spider-Verse' }, type: 'movie', tmdbId: 569094, poster: '/hvfwCeSTgsExmz9l31dKkfR83DH.jpg' },
        { title: { fr: 'Pauvres créatures', en: 'Poor Things' }, type: 'movie', tmdbId: 792307, poster: '/roRjNH7cRVrZQYv1Ex8ownMu2ey.jpg' },
        { title: 'Everything Everywhere All at Once', type: 'movie', tmdbId: 545611, poster: '/qHy7BlA1I3iUEIGp7atsMjSNJSK.jpg' },
        { title: 'Severance', type: 'tv', tmdbId: 95396, poster: '/xmjW474DJ27bqTYNvS4MvraJgiQ.jpg' },
        { title: 'Parasite', type: 'movie', tmdbId: 496243, poster: '/7hLSzZX2jROmEXz2aEoh6JKUFy2.jpg' },
        { title: 'Fallout', type: 'tv', tmdbId: 106379, poster: '/eyG7Rb6r4oIYQR07qUVq0gJ2gDj.jpg' },
        { title: 'House of the Dragon', type: 'tv', tmdbId: 94997, poster: '/lP73xk4HGJ9CPxDWouzKzK6j82o.jpg' },
        { title: 'Killers of the Flower Moon', type: 'movie', tmdbId: 466420, poster: '/t51ReMWxWcAOqKrGKw29OK2WhNz.jpg' },
    ],
    genres: [['scifi', 45], ['drama', 42], ['adventure', 30], ['comedy', 23], ['animation', 19]],
    uniqueTitles: 96,
    types: [47, 34, 19],
    hours: [2, 1, 0, 0, 0, 0, 1, 2, 4, 3, 2, 3, 6, 4, 3, 4, 6, 9, 13, 18, 24, 25, 16, 8],
    peakHour: 21,
    weekday: [20, 10, 9, 11, 12, 17, 21],
    first: { title: 2, at: '01-03T21:17' },
    last: { title: 3, at: '12-30T20:42' },
    record: { day: '12-30', minutes: 420 },
    rewatch: { title: 2, count: 5 },
    watchAge: 2016,
    activeDays: 174,
    streak: 9,
    percentile: 88,
    eras: [
        { from: 1, to: 4, genre: 'scifi', share: 52, coverage: 100, title: 2 },
        { from: 5, to: 8, genre: 'animation', share: 44, coverage: 96, title: 1 },
        { from: 9, to: 12, genre: 'drama', share: 64, coverage: 91, title: 0 },
    ],
    winners: [2, 0, 1],
    pages: [['home', 180], ['movies', 126], ['movie-details', 84]],
    community: { posted: 48, replies: 27, discussed: 18, text: null, title: 0, month: 6, day: 18, reactions: 62, repliesTo: 19, contributions: [21, 14, 9] },
};

/**
 * Les autres spectateurs d'essai (`?test=true&profil=<nom>`) : un par ambiance,
 * plus un petit nouveau, pour voir le Wrapped avec d'autres couleurs, d'autres
 * musiques, d'autres affiches et d'autres chiffres.
 */
const PROFILES: Record<string, TestProfile> = {
    // Ambiance « thrill » : l'accro aux frissons, pic en octobre.
    frissons: {
        persona: 'horror',
        monthly: [900, 820, 1100, 980, 950, 1180, 1420, 1310, 1640, 2960, 1520, 1700],
        titles: [
            { title: 'Stranger Things', type: 'tv', tmdbId: 66732, year: 2016, poster: '/iGZkjG3BDTuWsWu9Cdmh2jh3q7d.jpg', backdrop: '/9P4IIMYY3HifqeruZq0ZZ9g7YUi.jpg', vote: 8.5, genres: ['scifiFantasy', 'mystery', 'drama'], minutes: 1980, race: [0, 0, 0, 1, 2, 4, 6, 5, 3, 2, 1, 1] },
            { title: { fr: 'Conjuring : Les Dossiers Warren', en: 'The Conjuring' }, type: 'movie', tmdbId: 138843, year: 2013, poster: '/vOnTvcSsxdJWL9xgauljHHmFSN4.jpg', backdrop: '/ecKQlAEG95k62SMGhvX83oEqANK.jpg', vote: 7.5, genres: ['horror', 'thriller', 'mystery'], minutes: 640, race: [0, 0, 0, 0, 0, 0, 0, 1, 2, 9, 2, 1] },
            { title: { fr: 'Hérédité', en: 'Hereditary' }, type: 'movie', tmdbId: 493922, year: 2018, poster: '/5Bz0u7xEyOUnGi4ov3rZKqKYCuH.jpg', backdrop: '/pS9Aub8MPyQbENblGD8mHeaqMuv.jpg', vote: 7.3, genres: ['horror', 'mystery', 'thriller'], minutes: 520, race: [1, 1, 1, 1, 1, 1, 1, 1, 2, 3, 1, 1] },
            { title: 'Get Out', type: 'movie', tmdbId: 419430, year: 2017, poster: '/8WzjAhgc4HvpN3Y6LLCc6AbpIhF.jpg', backdrop: '/bBQHALHRAaaORlPNXv7fNcRXYdx.jpg', vote: 7.6, genres: ['mystery', 'thriller', 'horror'], minutes: 470, race: [5, 4, 3, 2, 1, 0, 0, 0, 0, 1, 0, 0] },
            { title: 'Smile', type: 'movie', tmdbId: 882598, year: 2022, poster: '/3kbtoJw6ZN0UUQhSuiRbAatr2kV.jpg', backdrop: '/kMZIMqEXO5MFd5Y1Ha2jZZF4pvF.jpg', vote: 6.7, genres: ['horror', 'mystery'], minutes: 410, race: [0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 3, 2] },
        ],
        others: [
            { title: { fr: 'Ça', en: 'It' }, type: 'movie', tmdbId: 346364, poster: '/3SUz0F0I2Bodcj9Ev2pYSWnE9zp.jpg' },
            { title: { fr: 'L’Exorciste', en: 'The Exorcist' }, type: 'movie', tmdbId: 9552, poster: '/zApG4BHUfOsCbNcPfyHk6cKDboI.jpg' },
            { title: { fr: 'Sans un bruit', en: 'A Quiet Place' }, type: 'movie', tmdbId: 447332, poster: '/xlJCSHnR7sbaibX3OY97vEmsjxt.jpg' },
            { title: 'Midsommar', type: 'movie', tmdbId: 530385, poster: '/17pvY55Zr60niVovNvgt72mwvES.jpg' },
            { title: 'Insidious', type: 'movie', tmdbId: 49018, poster: '/mmyqYYJTMtCBlUNr0JAp5R59X8H.jpg' },
            { title: 'The Haunting of Hill House', type: 'tv', tmdbId: 72844, poster: '/fxXsZG4p0hjlMuF1q674dLuJdxV.jpg' },
            { title: { fr: 'La Main', en: 'Talk to Me' }, type: 'movie', tmdbId: 1008042, poster: '/yoZmZOIk35ZuH0WJoakB81ypHUH.jpg' },
            { title: { fr: 'Shining', en: 'The Shining' }, type: 'movie', tmdbId: 694, poster: '/cnniZQGtjK8kh2tsjih4GtkX6bl.jpg' },
            { title: 'Sinister', type: 'movie', tmdbId: 82507, poster: '/qKXxPnsnVbtxFSwhxvKGZTUd5mm.jpg' },
            { title: 'Nope', type: 'movie', tmdbId: 762504, poster: '/b1z84OMbtzmFWsiQWyonoPqWY2Z.jpg' },
            { title: 'Scream', type: 'movie', tmdbId: 646385, poster: '/aT6z49r0Ewan23H74creoLDLIVL.jpg' },
        ],
        genres: [['horror', 48], ['thriller', 27], ['mystery', 14], ['drama', 7], ['scifi', 4]],
        uniqueTitles: 71,
        types: [58, 38, 4],
        hours: [9, 5, 2, 1, 0, 0, 0, 0, 1, 1, 1, 2, 3, 2, 2, 2, 3, 5, 8, 12, 16, 20, 24, 18],
        peakHour: 22,
        weekday: [14, 9, 9, 10, 12, 22, 24],
        first: { title: 3, at: '01-02T22:40' },
        last: { title: 4, at: '12-28T23:55' },
        record: { day: '10-31', minutes: 540 },
        rewatch: { title: 1, count: 4 },
        watchAge: 2017,
        activeDays: 151,
        streak: 12,
        percentile: 74,
        eras: [
            { from: 1, to: 4, genre: 'thriller', share: 48, coverage: 100, title: 3 },
            { from: 5, to: 8, genre: 'mystery', share: 51, coverage: 94, title: 0 },
            { from: 9, to: 12, genre: 'horror', share: 71, coverage: 97, title: 1 },
        ],
        winners: [1, 0],
        pages: [['home', 140], ['movies', 110], ['movie-details', 70]],
        community: { posted: 31, replies: 12, discussed: 14, text: { fr: 'J’ai dormi avec la lumière allumée pendant trois jours. Meilleur film d’horreur de la décennie, je ne discute pas.', en: 'I slept with the lights on for three days. Best horror film of the decade, no debate.' }, title: 2, month: 10, day: 31, reactions: 88, repliesTo: 24, contributions: [12, 9, 6] },
    },
    // Ambiance « rush » : l'accro à l'adrénaline, beaucoup de films, pic l'été.
    action: {
        persona: 'action',
        monthly: [1400, 1300, 1500, 1650, 1900, 2400, 2900, 2700, 1800, 1500, 1450, 1900],
        titles: [
            { title: 'Reacher', type: 'tv', tmdbId: 108978, year: 2022, poster: '/qrJOCIAcvPmyZ63KajWTalQtqPT.jpg', backdrop: '/pF0qkRsrHkdYadPWY9AMeFZfcwk.jpg', vote: 8.1, genres: ['actionAdventure', 'crime', 'drama'], minutes: 1460, race: [0, 3, 6, 5, 3, 1, 0, 0, 0, 1, 3, 4] },
            { title: { fr: 'John Wick : Chapitre 4', en: 'John Wick: Chapter 4' }, type: 'movie', tmdbId: 603692, year: 2023, poster: '/n1YTIyhAqqqFyDGFTzV7WaU1JfK.jpg', backdrop: '/7I6VUdPj6tQECNHdviJkUHD2u89.jpg', vote: 7.7, genres: ['action', 'thriller', 'crime'], minutes: 820, race: [2, 1, 1, 1, 1, 2, 3, 2, 1, 1, 1, 2] },
            { title: { fr: 'Top Gun : Maverick', en: 'Top Gun: Maverick' }, type: 'movie', tmdbId: 361743, year: 2022, poster: '/uuwi4wwG6HAHVqaEvJDx6gI773N.jpg', backdrop: '/AaV1YIdWKnjAIAOe8UUKBFm327v.jpg', vote: 8.2, genres: ['action', 'drama'], minutes: 690, race: [0, 0, 0, 0, 1, 4, 6, 5, 1, 0, 0, 0] },
            { title: { fr: 'Mad Max : Fury Road', en: 'Mad Max: Fury Road' }, type: 'movie', tmdbId: 76341, year: 2015, poster: '/oLy2V6AWSEfdPgKOtrSGnwB3Q2R.jpg', backdrop: '/uT895WNwm0aIJRtGizcQhrejWUo.jpg', vote: 7.6, genres: ['action', 'adventure', 'scifi'], minutes: 560, race: [4, 3, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1] },
            { title: { fr: 'Mission : Impossible - Dead Reckoning', en: 'Mission: Impossible - Dead Reckoning' }, type: 'movie', tmdbId: 575264, year: 2023, poster: '/bdYbHxECXsN169pVrTz2TobFqXb.jpg', backdrop: '/628Dep6AxEtDxjZoGP78TsOxYbK.jpg', vote: 7.5, genres: ['action', 'thriller'], minutes: 480, race: [0, 0, 0, 0, 0, 0, 2, 4, 3, 1, 0, 0] },
        ],
        others: [
            { title: 'John Wick', type: 'movie', tmdbId: 245891, poster: '/7yCzmVL0BI1aSvzgN3jCtXLtyFR.jpg' },
            { title: { fr: 'The Dark Knight : Le Chevalier noir', en: 'The Dark Knight' }, type: 'movie', tmdbId: 155, poster: '/pyNXnq8QBWoK3b37RS6C3axwUOy.jpg' },
            { title: 'Gladiator', type: 'movie', tmdbId: 98, poster: '/3fDI4D5rWefyUs7kLcvyafwBEmZ.jpg' },
            { title: { fr: 'Tyler Rake', en: 'Extraction' }, type: 'movie', tmdbId: 545609, poster: '/qVHWs56TvXCKGjsmghWHFRqtKlF.jpg' },
            { title: 'The Boys', type: 'tv', tmdbId: 76479, poster: '/4Tw8TB9ikrcgzJgR0LOvgfnXD74.jpg' },
            { title: { fr: 'Fast & Furious X', en: 'Fast X' }, type: 'movie', tmdbId: 385687, poster: '/v1467wvoQIXlVY5MtAqt3PUtOdH.jpg' },
            { title: { fr: 'Piège de cristal', en: 'Die Hard' }, type: 'movie', tmdbId: 562, poster: '/1nOVVjbf8ucbeLmIlK5D2kCQQST.jpg' },
            { title: { fr: 'Equalizer', en: 'The Equalizer' }, type: 'movie', tmdbId: 156022, poster: '/un8nwv94ERfZEypyuzEdR7UJ8l5.jpg' },
            { title: 'Edge of Tomorrow', type: 'movie', tmdbId: 137113, poster: '/mZgaULvOfCMc2MVKm0DzDLvi5ZU.jpg' },
            { title: 'Heat', type: 'movie', tmdbId: 949, poster: '/e0xv5Y7UVrhKEVy1g3URMLLVDYB.jpg' },
            { title: 'Lupin', type: 'tv', tmdbId: 96677, poster: '/sOUWRai0215iUSMackrZx3Y1j05.jpg' },
            { title: { fr: 'Furiosa — Une saga Mad Max', en: 'Furiosa: A Mad Max Saga' }, type: 'movie', tmdbId: 786892, poster: '/hbxqFdWXHeLIJfagMMhVG5SV5tb.jpg' },
        ],
        genres: [['action', 55], ['thriller', 31], ['adventure', 24], ['crime', 16], ['scifi', 9]],
        uniqueTitles: 112,
        types: [66, 30, 4],
        hours: [3, 1, 0, 0, 0, 0, 0, 1, 2, 2, 2, 4, 6, 5, 6, 8, 10, 12, 14, 18, 22, 19, 12, 6],
        peakHour: 20,
        weekday: [18, 11, 10, 12, 13, 18, 22],
        first: { title: 3, at: '01-01T15:30' },
        last: { title: 0, at: '12-29T21:10' },
        record: { day: '07-14', minutes: 600 },
        rewatch: { title: 3, count: 6 },
        watchAge: 2019,
        activeDays: 203,
        streak: 16,
        percentile: 93,
        eras: [
            { from: 1, to: 4, genre: 'crime', share: 46, coverage: 99, title: 0 },
            { from: 5, to: 8, genre: 'action', share: 68, coverage: 100, title: 2 },
            { from: 9, to: 12, genre: 'thriller', share: 41, coverage: 92, title: 1 },
        ],
        winners: [1, 0],
        pages: [['home', 160], ['movies', 190], ['movie-details', 95]],
        community: { posted: 12, replies: 4, discussed: 7, text: { fr: 'La scène de l’escalier, c’est du jamais vu. J’ai mis pause juste pour respirer.', en: 'The staircase scene is something else. I paused just to breathe.' }, title: 1, month: 3, day: 24, reactions: 41, repliesTo: 9, contributions: [5, 4, 3] },
    },
    // Ambiance « heart » : le grand romantique, beaucoup le dimanche.
    romance: {
        persona: 'romance',
        monthly: [1500, 1900, 1300, 1200, 1250, 1100, 1000, 1150, 1300, 1450, 1700, 2100],
        titles: [
            { title: { fr: 'La Chronique des Bridgerton', en: 'Bridgerton' }, type: 'tv', tmdbId: 91239, year: 2020, poster: '/hiEIKOkaP1PcWUeqjWeKr8eWF1Q.jpg', backdrop: '/6umsRLI7t0ydFwCl0JNEIO0q2LH.jpg', vote: 8, genres: ['drama', 'romance'], minutes: 1720, race: [1, 2, 1, 1, 3, 6, 5, 2, 1, 1, 1, 1] },
            { title: 'Normal People', type: 'tv', tmdbId: 89905, year: 2020, poster: '/n18aJdXnJ0MgvRGAzq1riPwXFzc.jpg', backdrop: '/w8rTBScgj2MON7eGN7raoU5qChJ.jpg', vote: 8.1, genres: ['drama', 'romance'], minutes: 690, race: [4, 6, 3, 1, 0, 0, 0, 0, 0, 0, 0, 0] },
            { title: 'La La Land', type: 'movie', tmdbId: 313369, year: 2016, poster: '/5KIj6aioW1UtUT1IV0qqW5iZbNH.jpg', backdrop: '/nlPCdZlHtRNcF6C9hzUH4ebmV1w.jpg', vote: 7.9, genres: ['comedy', 'drama', 'romance', 'music'], minutes: 540, race: [1, 2, 0, 0, 0, 0, 0, 0, 1, 1, 2, 3] },
            { title: { fr: 'Orgueil et Préjugés', en: 'Pride & Prejudice' }, type: 'movie', tmdbId: 4348, year: 2005, poster: '/dn2tyLAx5syITEQ9989iQ79eMNW.jpg', backdrop: '/1Onam6oWyFAUCcoxtdWkACtEiNr.jpg', vote: 8, genres: ['drama', 'romance'], minutes: 500, race: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2] },
            { title: { fr: 'Past Lives - Nos vies d’avant', en: 'Past Lives' }, type: 'movie', tmdbId: 666277, year: 2023, poster: '/aFAANQwb3dYudPHXaQZX5NwVuTO.jpg', backdrop: '/7HR38hMBl23lf38MAN63y4pKsHz.jpg', vote: 7.7, genres: ['drama', 'romance'], minutes: 330, race: [0, 0, 0, 0, 0, 0, 0, 0, 2, 3, 4, 2] },
        ],
        others: [
            { title: 'Titanic', type: 'movie', tmdbId: 597, poster: '/vpsvHLkoeKUjceIMeNSqCp3xEyY.jpg' },
            { title: { fr: 'N’oublie jamais', en: 'The Notebook' }, type: 'movie', tmdbId: 11036, poster: '/t3TvNqHTLU1pMVdjG3lF7dSiG8s.jpg' },
            { title: 'Outlander', type: 'tv', tmdbId: 56570, poster: '/yq2O5h2fIEVurWEmnOvlPXoFRcX.jpg' },
            { title: 'Call Me by Your Name', type: 'movie', tmdbId: 398818, poster: '/mLXvHMUiob0fgT4G6RazE6X7SY0.jpg' },
            { title: 'Before Sunrise', type: 'movie', tmdbId: 76, poster: '/vLY17UVvhwXpEjnTqTYqlmuO2py.jpg' },
            { title: 'Love Actually', type: 'movie', tmdbId: 508, poster: '/rJAML5icaPEkj8CU4wLHjpL4RWd.jpg' },
            { title: { fr: 'Il était Temps', en: 'About Time' }, type: 'movie', tmdbId: 122906, poster: '/eoOvm8cUtjxmfHX6i6a3maEhjCj.jpg' },
            { title: { fr: 'Le Fabuleux Destin d’Amélie Poulain', en: 'Amélie' }, type: 'movie', tmdbId: 194, poster: '/tdXtLG6L1QMwrv0MNdW6B9IwC8B.jpg' },
            { title: { fr: 'Coup de foudre à Notting Hill', en: 'Notting Hill' }, type: 'movie', tmdbId: 509, poster: '/8KHWL693DvfiDzrSp1n5Ox5GOup.jpg' },
            { title: { fr: 'Tout sauf toi', en: 'Anyone but You' }, type: 'movie', tmdbId: 1072790, poster: '/41Dg2A3EsS3mAjeqVH1c2EdeGU3.jpg' },
        ],
        genres: [['romance', 51], ['drama', 46], ['comedy', 18], ['music', 8], ['history', 6]],
        uniqueTitles: 64,
        types: [44, 54, 2],
        hours: [2, 1, 0, 0, 0, 0, 0, 1, 2, 3, 4, 4, 5, 6, 7, 7, 8, 10, 12, 16, 20, 21, 14, 6],
        peakHour: 21,
        weekday: [28, 9, 8, 10, 11, 14, 20],
        first: { title: 3, at: '01-04T20:05' },
        last: { title: 2, at: '12-25T21:30' },
        record: { day: '02-14', minutes: 480 },
        rewatch: { title: 3, count: 7 },
        watchAge: 2014,
        activeDays: 162,
        streak: 11,
        percentile: 81,
        eras: [
            { from: 1, to: 4, genre: 'drama', share: 58, coverage: 100, title: 1 },
            { from: 5, to: 8, genre: 'romance', share: 63, coverage: 95, title: 0 },
            { from: 9, to: 12, genre: 'comedy', share: 37, coverage: 90, title: 2 },
        ],
        winners: [2, 0],
        pages: [['home', 150], ['movies', 90], ['movie-details', 80]],
        community: { posted: 64, replies: 41, discussed: 22, text: { fr: 'La dernière scène dans le taxi… j’ai pleuré comme jamais. Ce film devrait être remboursé par la sécu.', en: 'That last scene in the taxi… I cried like never before. This film should be prescribed.' }, title: 4, month: 10, day: 5, reactions: 104, repliesTo: 33, contributions: [26, 18, 9] },
    },
    // Ambiance « neon » : le passionné d'anime, énormément d'heures, très tard le soir.
    anime: {
        persona: 'weeb-supreme',
        monthly: [3100, 2800, 3300, 3600, 3200, 3900, 4400, 4100, 3500, 3800, 4200, 4600],
        titles: [
            { title: 'One Piece', type: 'anime', tmdbId: 37854, year: 1999, poster: '/iEqtiZUuN3Ghlyw3nAZk33vijZJ.jpg', backdrop: '/v38qp4bySLTXYu3MF8r5GD51FN3.jpg', vote: 8.8, genres: ['animation', 'actionAdventure', 'comedy'], minutes: 9800, race: [6, 6, 5, 5, 4, 4, 5, 5, 4, 4, 4, 5] },
            { title: 'Jujutsu Kaisen', type: 'anime', tmdbId: 95479, year: 2020, poster: '/w2Shg7bI5WB7LINt1KxB7eihO8s.jpg', backdrop: '/gmECX1DvFgdUPjtio2zaL8BPYPu.jpg', vote: 8.6, genres: ['animation', 'actionAdventure', 'scifiFantasy'], minutes: 2400, race: [0, 0, 0, 0, 1, 3, 6, 5, 2, 1, 1, 1] },
            { title: 'Demon Slayer : Kimetsu no Yaiba', type: 'anime', tmdbId: 85937, year: 2019, poster: '/7Uj6vqmznWQ3w3hpQ1eIY9mMyMw.jpg', backdrop: '/nTvM4mhqNlHIvUkI1gVnW6XP7GG.jpg', vote: 8.6, genres: ['animation', 'actionAdventure', 'scifiFantasy'], minutes: 1900, race: [5, 6, 4, 2, 1, 0, 0, 0, 0, 0, 0, 0] },
            { title: 'Chainsaw Man', type: 'anime', tmdbId: 114410, year: 2022, poster: '/mIz0eKhzHuSPeRSePCyoCt9bKVp.jpg', backdrop: '/5DUMPBSnHOZsbBv81GFXZXvDpo6.jpg', vote: 8.5, genres: ['animation', 'actionAdventure'], minutes: 1300, race: [0, 0, 0, 0, 0, 0, 0, 0, 2, 5, 4, 2] },
            { title: 'Your Name.', type: 'movie', tmdbId: 372058, year: 2016, poster: '/zyHjvVRgKOt9wgVx4ikp2kGArGF.jpg', backdrop: '/mMtUybQ6hL24FXo0F3Z4j2KG7kZ.jpg', vote: 8.5, genres: ['animation', 'romance', 'drama'], minutes: 420, race: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2] },
        ],
        others: [
            { title: { fr: 'L’Attaque des Titans', en: 'Attack on Titan' }, type: 'anime', tmdbId: 1429, poster: '/cEnxvrGIGwLz7ZfCx3g8oULJxrr.jpg' },
            { title: { fr: 'Naruto Shippuden', en: 'Naruto Shippūden' }, type: 'anime', tmdbId: 31910, poster: '/trpC27FSu6GIjPVzhuCvTJ3wifD.jpg' },
            { title: { fr: 'Le Voyage de Chihiro', en: 'Spirited Away' }, type: 'movie', tmdbId: 129, poster: '/12TAqK0AUgdcYE9ZYZ9r7ASbH5Q.jpg' },
            { title: 'SPY x FAMILY', type: 'anime', tmdbId: 120089, poster: '/vaIREdPGZOnW9Jrs86mheVVlIQQ.jpg' },
            { title: 'Solo Leveling', type: 'anime', tmdbId: 127532, poster: '/eCD7WS9h4lCT8N4Xavc9u8R1IGk.jpg' },
            { title: 'My Hero Academia', type: 'anime', tmdbId: 65930, poster: '/dmUuNVWAJumRkDNuauFaLSvga00.jpg' },
            { title: 'Hunter x Hunter', type: 'anime', tmdbId: 46298, poster: '/9WxfAQquTun9ATkV6iAeFHMkqxv.jpg' },
            { title: 'Death Note', type: 'anime', tmdbId: 13916, poster: '/iigTJJskR1PcjjXqxdyJwVB3BoU.jpg' },
            { title: { fr: 'Princesse Mononoké', en: 'Princess Mononoke' }, type: 'movie', tmdbId: 128, poster: '/1AfSDxBTYYtQRVY2V1ISgxXNPVx.jpg' },
            { title: 'Suzume', type: 'movie', tmdbId: 916224, poster: '/hOJYwkVSgXtE3BJFN0bRPKdLJLj.jpg' },
            { title: 'Haikyu!!', type: 'anime', tmdbId: 60863, poster: '/qNKaeunuUdL0smnowVVgShCkWZ4.jpg' },
            { title: { fr: 'DAN DA DAN', en: 'Dan Da Dan' }, type: 'anime', tmdbId: 240411, poster: '/dse3OM0apuA6HZt4gznRMmUirM3.jpg' },
        ],
        genres: [['animation', 82], ['actionAdventure', 61], ['scifiFantasy', 38], ['comedy', 21], ['drama', 14]],
        uniqueTitles: 58,
        types: [6, 9, 85],
        hours: [20, 16, 10, 5, 2, 1, 0, 0, 1, 1, 2, 3, 4, 4, 4, 5, 7, 9, 11, 13, 16, 19, 23, 24],
        peakHour: 23,
        weekday: [17, 12, 13, 13, 14, 15, 16],
        first: { title: 2, at: '01-01T01:12' },
        last: { title: 0, at: '12-31T02:05' },
        record: { day: '07-20', minutes: 860 },
        rewatch: { title: 4, count: 8 },
        watchAge: 2021,
        activeDays: 318,
        streak: 64,
        percentile: 99,
        eras: [
            { from: 1, to: 4, genre: 'scifiFantasy', share: 54, coverage: 100, title: 2 },
            { from: 5, to: 8, genre: 'actionAdventure', share: 66, coverage: 100, title: 1 },
            { from: 9, to: 12, genre: 'animation', share: 88, coverage: 99, title: 3 },
        ],
        winners: [4, 0],
        pages: [['home', 260], ['movies', 40], ['movie-details', 150]],
        community: { posted: 132, replies: 97, discussed: 41, text: { fr: 'Épisode 1071 : j’ai réveillé tout l’immeuble à 2 h du matin. Oda est un génie, point.', en: 'Episode 1071: I woke the whole building at 2 a.m. Oda is a genius, period.' }, title: 0, month: 8, day: 6, reactions: 211, repliesTo: 58, contributions: [61, 30, 19] },
    },
    // Ambiance « sun » : le roi du rire, des séries comiques en boucle.
    rire: {
        persona: 'comedy',
        monthly: [1200, 1150, 1250, 1300, 1450, 1600, 1500, 1400, 1300, 1250, 1350, 1700],
        titles: [
            { title: 'The Office', type: 'tv', tmdbId: 2316, year: 2005, poster: '/2dApsoX4bd98szjrbj5i3syYOh2.jpg', backdrop: '/bY2J2Jq8rSrKm5xCFtzYzqFh44o.jpg', vote: 8.6, genres: ['comedy'], minutes: 3100, race: [4, 4, 3, 3, 3, 2, 2, 2, 3, 3, 3, 4] },
            { title: 'Brooklyn Nine-Nine', type: 'tv', tmdbId: 48891, year: 2013, poster: '/mpjlDzVjp7oyHUe2LaF9ltKe6f1.jpg', backdrop: '/9AeiA1XtP5sel2tAf9LaGeUjhDb.jpg', vote: 8.2, genres: ['comedy', 'crime'], minutes: 2500, race: [0, 0, 1, 3, 5, 6, 6, 4, 2, 1, 1, 1] },
            { title: 'Barbie', type: 'movie', tmdbId: 346698, year: 2023, poster: '/iuFNMS8U5cb6xfzi51Dbkovj7vM.jpg', backdrop: '/1esAE8sLJRWWFsLLeh5r3g2WanI.jpg', vote: 6.9, genres: ['comedy', 'adventure'], minutes: 380, race: [0, 0, 0, 0, 0, 2, 4, 3, 0, 0, 0, 0] },
            { title: 'Intouchables', type: 'movie', tmdbId: 77338, year: 2011, poster: '/usYMMeRiLZ2I5363w1XG25nXqvU.jpg', backdrop: '/q6OGlZ1KMEb14AC8KbPCxyNOal6.jpg', vote: 8.3, genres: ['drama', 'comedy'], minutes: 340, race: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 3] },
            { title: { fr: 'SuperGrave', en: 'Superbad' }, type: 'movie', tmdbId: 8363, year: 2007, poster: '/cmj66chVs6nWziOnCUeQPITGSlL.jpg', backdrop: '/coru98UcFBzJIU7bxZguxaePgu0.jpg', vote: 7.3, genres: ['comedy'], minutes: 290, race: [3, 2, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
        ],
        others: [
            { title: 'Friends', type: 'tv', tmdbId: 1668, poster: '/2koX1xLkpTQM4IZebYvKysFW1Nh.jpg' },
            { title: 'Parks and Recreation', type: 'tv', tmdbId: 8592, poster: '/5IOj62y2Eb2ngyYmEn1IJ7bFhzH.jpg' },
            { title: 'Ted Lasso', type: 'tv', tmdbId: 97546, poster: '/uRHsiw1wLxPHFXkkv4Ix1s0O6f4.jpg' },
            { title: 'The Grand Budapest Hotel', type: 'movie', tmdbId: 120467, poster: '/qcWTuWPu6x6t2MKt0MTfbResJiV.jpg' },
            { title: { fr: 'Bienvenue à Schitt’s Creek', en: 'Schitt’s Creek' }, type: 'tv', tmdbId: 61662, poster: '/iRfSzrPS5VYWQv7KVSEg2BZZL6C.jpg' },
            { title: 'Modern Family', type: 'tv', tmdbId: 1421, poster: '/k5Qg5rgPoKdh3yTJJrLtyoyYGwC.jpg' },
            { title: { fr: 'Frangins malgré eux', en: 'Step Brothers' }, type: 'movie', tmdbId: 12133, poster: '/4sOR9AzO52ebSwac5NO82NdjhWu.jpg' },
            { title: { fr: 'Very Bad Trip', en: 'The Hangover' }, type: 'movie', tmdbId: 18785, poster: '/dGOwVbGN5eJlgAnFwGRaANnyZMF.jpg' },
            { title: 'Superstore', type: 'tv', tmdbId: 62649, poster: '/A2ogFsUOqMPh1oUixYXJsJ2L8ji.jpg' },
            { title: 'What We Do in the Shadows', type: 'tv', tmdbId: 83631, poster: '/wa3ZQE9kLnqwN3vQ0NNjg1NPsCa.jpg' },
            { title: { fr: 'Le Dîner de cons', en: 'The Dinner Game' }, type: 'movie', tmdbId: 9421, poster: '/7ukFDHExWul2Zz3L0OH8CaZCp2Z.jpg' },
        ],
        genres: [['comedy', 72], ['crime', 19], ['drama', 14], ['family', 9], ['adventure', 6]],
        uniqueTitles: 47,
        types: [28, 71, 1],
        hours: [1, 0, 0, 0, 0, 0, 2, 5, 6, 3, 2, 4, 10, 8, 4, 3, 4, 6, 10, 14, 16, 13, 7, 3],
        peakHour: 20,
        weekday: [15, 13, 13, 14, 14, 15, 16],
        first: { title: 4, at: '01-01T12:30' },
        last: { title: 0, at: '12-30T19:45' },
        record: { day: '06-21', minutes: 450 },
        rewatch: { title: 0, count: 9 },
        watchAge: 2012,
        activeDays: 241,
        streak: 27,
        percentile: 86,
        eras: [
            { from: 1, to: 4, genre: 'comedy', share: 70, coverage: 100, title: 0 },
            { from: 5, to: 8, genre: 'crime', share: 39, coverage: 97, title: 1 },
            { from: 9, to: 12, genre: 'family', share: 28, coverage: 88, title: 3 },
        ],
        winners: [3, 0],
        pages: [['home', 120], ['movies', 60], ['movie-details', 55]],
        community: { posted: 22, replies: 30, discussed: 9, text: { fr: 'Neuvième fois que je la regarde en entier et je rigole toujours au même moment. C’est un problème ?', en: 'Ninth full rewatch and I still laugh at the same moment. Is that a problem?' }, title: 0, month: 12, day: 2, reactions: 57, repliesTo: 21, contributions: [9, 7, 2] },
    },
    // Ambiance « night » : l'oiseau de nuit, séries noires, presque tout après minuit.
    nuit: {
        persona: 'night-owl',
        monthly: [2100, 1900, 2000, 1800, 1700, 1600, 1750, 1850, 2000, 2200, 2400, 2600],
        titles: [
            { title: 'Breaking Bad', type: 'tv', tmdbId: 1396, year: 2008, poster: '/hVVxgGZFR3JaXmkstnG1IR9Qbt6.jpg', backdrop: '/tsRy63Mu5cu8etL1X7ZLyf7UP1M.jpg', vote: 9, genres: ['drama', 'crime'], minutes: 2900, race: [6, 7, 6, 4, 2, 1, 0, 0, 0, 0, 0, 0] },
            { title: 'Dark', type: 'tv', tmdbId: 70523, year: 2017, poster: '/vbG0zu0lIVDZZaUVOZuBIE9kno3.jpg', backdrop: '/3jDXL4Xvj3AzDOF6UH1xeyHW8MH.jpg', vote: 8.4, genres: ['crime', 'drama', 'mystery', 'scifiFantasy'], minutes: 1600, race: [0, 0, 0, 1, 3, 5, 6, 3, 1, 0, 0, 0] },
            { title: 'MINDHUNTER', type: 'tv', tmdbId: 67744, year: 2017, poster: '/fbKE87mojpIETWepSbD5Qt741fp.jpg', backdrop: '/lpDVJuIro21gtMj9iXMFKHuroZN.jpg', vote: 8.1, genres: ['crime', 'drama'], minutes: 1150, race: [0, 0, 0, 0, 0, 0, 0, 2, 5, 5, 2, 0] },
            { title: 'True Detective', type: 'tv', tmdbId: 46648, year: 2014, poster: '/v1pOP44wChdvxoGhnjSmhnzyDje.jpg', backdrop: '/v8YFr8BbU9qsO8PYIulzTeM6Qk.jpg', vote: 8.3, genres: ['drama', 'crime', 'mystery'], minutes: 980, race: [0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 5, 6] },
            { title: { fr: 'Seven', en: 'Se7en' }, type: 'movie', tmdbId: 807, year: 1995, poster: '/to6jUaLJonMuKW2YovtWfQKtLYP.jpg', backdrop: '/jwBs4djVIe9Kz3Vu9rsI9aEEKWU.jpg', vote: 8.4, genres: ['crime', 'mystery', 'thriller'], minutes: 380, race: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1] },
        ],
        others: [
            { title: 'Zodiac', type: 'movie', tmdbId: 1949, poster: '/7srXLwv88f1GGLE9quJBw7ZgxJD.jpg' },
            { title: 'Prisoners', type: 'movie', tmdbId: 146233, poster: '/fUk1f0iOAezl5PZ7gQW6nrguOXk.jpg' },
            { title: 'Gone Girl', type: 'movie', tmdbId: 210577, poster: '/7xkJ1ACu40BjzLHVPRILWjFvW7.jpg' },
            { title: { fr: 'Le Silence des agneaux', en: 'The Silence of the Lambs' }, type: 'movie', tmdbId: 274, poster: '/sSQDxwm4r28YpJSQVyVOtpYVs0E.jpg' },
            { title: 'Fargo', type: 'tv', tmdbId: 60622, poster: '/a3VW6khsyUVKrG0GBCWFG3NzWPX.jpg' },
            { title: 'Ozark', type: 'tv', tmdbId: 69740, poster: '/pCGyPVrI9Fzw6rE1Pvi4BIXF6ET.jpg' },
            { title: 'Sherlock', type: 'tv', tmdbId: 19885, poster: '/nBRtABdAHf4SWSAWHelXz0H6tY9.jpg' },
            { title: 'Shutter Island', type: 'movie', tmdbId: 11324, poster: '/fQ0vGVTtxjCdAJnxwPZ88O3Wzrh.jpg' },
            { title: 'Narcos', type: 'tv', tmdbId: 63351, poster: '/lE81IZv7mCYxbanB4ibDeivB1qs.jpg' },
            { title: 'Memento', type: 'movie', tmdbId: 77, poster: '/nK3cJaUWx1iaQ9Cs08JPtZqVzQ6.jpg' },
            { title: { fr: 'Night Call', en: 'Nightcrawler' }, type: 'movie', tmdbId: 242582, poster: '/pATJSq0OobFU9DmcKQUqQPpzDET.jpg' },
            { title: 'Chernobyl', type: 'tv', tmdbId: 87108, poster: '/hlLXt2tOPT6RRnjiUmoxyG1LTFi.jpg' },
        ],
        genres: [['crime', 58], ['drama', 49], ['mystery', 33], ['thriller', 17], ['scifi', 6]],
        uniqueTitles: 39,
        types: [18, 81, 1],
        hours: [24, 22, 17, 11, 5, 1, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 2, 2, 3, 4, 6, 9, 14, 20],
        peakHour: 0,
        weekday: [13, 14, 14, 14, 15, 15, 15],
        first: { title: 0, at: '01-01T00:48' },
        last: { title: 3, at: '12-30T03:15' },
        record: { day: '03-02', minutes: 610 },
        rewatch: { title: 4, count: 3 },
        watchAge: 2013,
        activeDays: 233,
        streak: 21,
        percentile: 91,
        eras: [
            { from: 1, to: 4, genre: 'drama', share: 62, coverage: 100, title: 0 },
            { from: 5, to: 8, genre: 'mystery', share: 49, coverage: 96, title: 1 },
            { from: 9, to: 12, genre: 'crime', share: 74, coverage: 98, title: 2 },
        ],
        winners: [4, 0],
        pages: [['home', 110], ['movies', 50], ['movie-details', 60]],
        community: { posted: 19, replies: 8, discussed: 6, text: { fr: '« I am the one who knocks. » Il est 4 h du matin et je n’arrive plus à dormir.', en: '“I am the one who knocks.” It’s 4 a.m. and I can’t sleep anymore.' }, title: 0, month: 2, day: 11, reactions: 73, repliesTo: 15, contributions: [8, 6, 4] },
    },
    // Ambiance « electric » : l'éternel curieux, des documentaires.
    curieux: {
        persona: 'documentary',
        monthly: [980, 1020, 1100, 1250, 1180, 1050, 900, 1000, 1300, 1400, 1500, 1620],
        titles: [
            { title: { fr: 'Planète Terre II', en: 'Planet Earth II' }, type: 'tv', tmdbId: 68595, year: 2016, poster: '/nQQ5FbbmaFaCtdrzLaLH1hmlzAv.jpg', backdrop: '/1DYpBOVdb7Mzc9DgMCdIBTN1JEC.jpg', vote: 8.6, genres: ['documentary'], minutes: 900, race: [3, 4, 3, 2, 1, 1, 0, 0, 1, 1, 1, 1] },
            { title: { fr: 'Notre planète', en: 'Our Planet' }, type: 'tv', tmdbId: 83880, year: 2019, poster: '/3zADtCUCrcQ2Ea5cvfmWFfMIwDk.jpg', backdrop: '/p8EUX6MPSNLxVwqO3fCYTi896Ro.jpg', vote: 8.5, genres: ['documentary'], minutes: 760, race: [0, 0, 1, 3, 4, 3, 2, 1, 0, 0, 0, 0] },
            { title: 'Making a Murderer', type: 'tv', tmdbId: 64439, year: 2015, poster: '/sy2nV3rCcJQaRK5M0NWvvTU7CBx.jpg', backdrop: '/i0bVPXHdvLQzE1Ld8dDwbCj1kOW.jpg', vote: 7.8, genres: ['documentary', 'crime'], minutes: 640, race: [0, 0, 0, 0, 0, 0, 0, 1, 4, 5, 2, 0] },
            { title: 'Oppenheimer', type: 'movie', tmdbId: 872585, year: 2023, poster: '/boAUuJBeID7VNp4L7LNMQs8mfQS.jpg', backdrop: '/neeNHeXjMF5fXoCJRsOmkNGC7q.jpg', vote: 8, genres: ['drama', 'history'], minutes: 360, race: [0, 0, 0, 0, 0, 0, 1, 2, 1, 0, 1, 2] },
            { title: 'Free Solo', type: 'movie', tmdbId: 515042, year: 2018, poster: '/v4QfYZMACODlWul9doN9RxE99ag.jpg', backdrop: '/z2uuQasY4gQJ8VDAFki746JWeQJ.jpg', vote: 7.9, genres: ['documentary', 'adventure'], minutes: 200, race: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 3] },
        ],
        others: [
            { title: { fr: 'Cosmos: Une odyssée à travers l’univers', en: 'Cosmos' }, type: 'tv', tmdbId: 58474, poster: '/aBfrU3NiTk2VSUw0QKmyoP2tIFy.jpg' },
            { title: 'The Last Dance', type: 'tv', tmdbId: 79525, poster: '/oVf4xGGbDtwVHiKn8uTuSriY7PH.jpg' },
            { title: { fr: 'Planète bleue', en: 'Blue Planet II' }, type: 'tv', tmdbId: 74313, poster: '/6uXWfPpKnkYMVWNu3MWzujFicMd.jpg' },
            { title: { fr: 'La Sagesse de la pieuvre', en: 'My Octopus Teacher' }, type: 'movie', tmdbId: 682110, poster: '/AaCMeTyRI2ojcQOrhV1GJaMutoB.jpg' },
            { title: { fr: 'Le 13e', en: '13th' }, type: 'movie', tmdbId: 407806, poster: '/tcKNWD6IFPPsvkpvyZ548naz0is.jpg' },
            { title: { fr: 'Au Royaume des fauves', en: 'Tiger King' }, type: 'tv', tmdbId: 100698, poster: '/yXJ8GV5w5X5tRhY6CrolULNlMF2.jpg' },
            { title: 'Interstellar', type: 'movie', tmdbId: 157336, poster: '/1pnigkWWy8W032o9TKDneBa3eVK.jpg' },
            { title: 'Chernobyl', type: 'tv', tmdbId: 87108, poster: '/hlLXt2tOPT6RRnjiUmoxyG1LTFi.jpg' },
            { title: { fr: 'Planète Terre', en: 'Planet Earth' }, type: 'tv', tmdbId: 1044, poster: '/q60DbqXtrJ6BJvz0BhMyzowOdA3.jpg' },
        ],
        genres: [['documentary', 63], ['history', 21], ['crime', 15], ['drama', 12], ['adventure', 7]],
        uniqueTitles: 83,
        types: [36, 63, 1],
        hours: [1, 0, 0, 0, 0, 0, 1, 3, 4, 3, 3, 4, 7, 6, 4, 4, 5, 7, 11, 15, 18, 16, 9, 3],
        peakHour: 20,
        weekday: [19, 11, 11, 12, 12, 15, 20],
        first: { title: 0, at: '01-05T18:20' },
        last: { title: 4, at: '12-27T20:00' },
        record: { day: '11-11', minutes: 390 },
        rewatch: { title: 3, count: 3 },
        watchAge: 2017,
        activeDays: 188,
        streak: 10,
        percentile: 77,
        eras: [
            { from: 1, to: 4, genre: 'documentary', share: 71, coverage: 100, title: 0 },
            { from: 5, to: 8, genre: 'history', share: 34, coverage: 93, title: 3 },
            { from: 9, to: 12, genre: 'crime', share: 42, coverage: 95, title: 2 },
        ],
        winners: [3, 0],
        pages: [['home', 130], ['movies', 100], ['movie-details', 140]],
        community: { posted: 27, replies: 35, discussed: 16, text: { fr: 'L’épisode des iguanes et des serpents, c’est mieux que n’importe quel film d’action.', en: 'The iguana versus snakes episode beats any action movie.' }, title: 0, month: 2, day: 9, reactions: 49, repliesTo: 17, contributions: [11, 8, 5] },
    },
    // Le petit nouveau : arrivé en septembre, trois titres, aucun commentaire.
    petit: {
        persona: 'snacker',
        monthly: [0, 0, 0, 0, 0, 0, 0, 0, 180, 260, 210, 330],
        titles: [
            { title: { fr: 'Mercredi', en: 'Wednesday' }, type: 'tv', tmdbId: 119051, year: 2022, poster: '/1UzED7WZJgzEIeVz1xiuZ1529nb.jpg', backdrop: '/iHSwvRVsRyxpX7FE7GbviaDvgGZ.jpg', vote: 8.3, genres: ['comedy', 'mystery', 'scifiFantasy'], minutes: 420, race: [0, 0, 0, 0, 0, 0, 0, 0, 1, 3, 2, 1] },
            { title: 'Arcane', type: 'tv', tmdbId: 94605, year: 2021, poster: '/ypS7R36Vjcn51zZsXsta5onnaCo.jpg', backdrop: '/5cvnxEHT3e39DvT6ARw4GNCFrB0.jpg', vote: 8.7, genres: ['animation', 'scifiFantasy', 'actionAdventure'], minutes: 260, race: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 3] },
            { title: 'Interstellar', type: 'movie', tmdbId: 157336, year: 2014, poster: '/1pnigkWWy8W032o9TKDneBa3eVK.jpg', backdrop: '/8sNiAPPYU14PUepFNeSNGUTiHW.jpg', vote: 8.5, genres: ['adventure', 'drama', 'scifi'], minutes: 169, race: [0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0] },
        ],
        others: [
            { title: 'Stranger Things', type: 'tv', tmdbId: 66732, poster: '/iGZkjG3BDTuWsWu9Cdmh2jh3q7d.jpg' },
            { title: { fr: 'Super Mario Bros., le film', en: 'The Super Mario Bros. Movie' }, type: 'movie', tmdbId: 502356, poster: '/fWy0eCAlwqdBG2V1yXHhs03sCld.jpg' },
            { title: 'Game of Thrones', type: 'tv', tmdbId: 1399, poster: '/eRMfekBOnwyE9G0ffyEJIBOjX2n.jpg' },
            { title: 'Loki', type: 'tv', tmdbId: 84958, poster: '/zNwEwSXojMrQapZHQx5fO8iph4R.jpg' },
        ],
        genres: [['scifi', 44], ['comedy', 31], ['mystery', 25], ['animation', 20], ['drama', 12]],
        uniqueTitles: 7,
        types: [22, 78, 0],
        hours: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 1, 2, 4, 6, 7, 5, 2, 0],
        peakHour: 20,
        weekday: [22, 8, 9, 10, 11, 18, 22],
        first: { title: 2, at: '09-14T20:30' },
        last: { title: 1, at: '12-21T21:05' },
        record: { day: '10-19', minutes: 190 },
        rewatch: { title: 2, count: 2 },
        watchAge: 2020,
        activeDays: 19,
        streak: 3,
        percentile: 23,
        eras: [
            { from: 9, to: 10, genre: 'mystery', share: 62, coverage: 100, title: 0 },
            { from: 11, to: 12, genre: 'animation', share: 51, coverage: 100, title: 1 },
        ],
        winners: [2, 0],
        pages: [['home', 40], ['movies', 18], ['movie-details', 12]],
        community: null,
    },
};

/** Noms des profils d'essai, pour `?test=true&profil=<nom>` (sans lui, ou nom inconnu : le touche-à-tout d'origine). */
export const WRAPPED_TEST_PROFILES = Object.keys(PROFILES);

/**
 * Données entièrement fictives, identiques pour A et B, recréées à chaque appel.
 * `personaId` change seulement le profil de spectateur (et donc sa statuette) ;
 * `profileName` choisit un autre spectateur d'essai (`WRAPPED_TEST_PROFILES`).
 */
export function createWrappedTestData(year: number, locale: string, t: TFunction, personaId?: string, profileName?: string | null): WrappedData {
    const spec = (profileName && Object.prototype.hasOwnProperty.call(PROFILES, profileName) && PROFILES[profileName]) || OMNIVORE;
    const french = locale.startsWith('fr');
    const local = (text: string | { fr: string; en: string }) => (typeof text === 'string' ? text : french ? text.fr : text.en);
    const genreName = (key: string) => displayedGenre(t, WRAPPED_GENRE_IDS[key], key);
    const hm = (minutes: number) => `${Math.floor(minutes / 60)} ${t('wrapped.hoursShort')} ${minutes % 60} ${t('wrapped.minutesShort')}`;

    const monthlyGraph = spec.monthly.map((minutes, index) => ({ month: index + 1, minutes }));
    const totalMinutes = monthlyGraph.reduce((sum, month) => sum + month.minutes, 0);
    const peak = monthlyGraph.reduce((best, month) => month.minutes > best.minutes ? month : best);
    const uniqueTitles = spec.uniqueTitles;
    const totalSessions = Math.round(totalMinutes / 72);
    const topGenres = spec.genres.map(([key, percent]) => ({
        name: genreName(key),
        minutes: Math.round(totalMinutes * percent / 100),
        percent,
    }));
    const topContent: WrappedTopContent[] = spec.titles.map((item, index) => ({
        rank: index + 1, title: local(item.title), type: item.type, tmdbId: item.tmdbId, year: item.year,
        poster_path: item.poster, backdrop_path: item.backdrop, vote_average: item.vote,
        genres: item.genres.map(genreName), minutes: item.minutes, hours: Math.round(item.minutes / 60),
    }));
    const typeMinutes = distribute(totalMinutes, spec.types);
    const typeCounts = distribute(uniqueTitles, spec.types);
    const hourMinutes = distribute(totalMinutes, spec.hours);
    const weekdayMinutes = distribute(totalMinutes, spec.weekday);
    const lastDate = `${year}-${spec.last.at}:00Z`;
    const recordDate = `${year}-${spec.record.day}`;
    const recordMinutes = spec.record.minutes;
    const duration = hm(totalMinutes);
    const rewatched = topContent[spec.rewatch.title];
    const persona = {
        id: personaId ?? spec.persona, title: t(`wrappedStory.personas.${personaId ?? spec.persona}`, { defaultValue: t('wrappedStory.personas.default') }), emoji: '🎬',
        subtitle: t('wrappedStory.personaLabel'), description: t('wrappedStory.introCaption'), color: '#a855f7',
    };
    const slides: WrappedSlide[] = [
        { type: 'intro', title: t('wrapped.yourYear'), subtitle: String(year), text: t('wrapped.spentOnMovix'), highlight: duration },
        { type: 'timeline', title: t('wrappedStory.timelineTitle'), subtitle: t('wrapped.mostActiveMonth'), text: t('wrappedStory.timelineCaption', { duration: hm(peak.minutes) }) },
        { type: 'top-genres', title: t('wrapped.topGenres'), subtitle: t('wrappedStory.genresCaption'), text: '' },
        { type: 'quiz', title: t('wrapped.quizTitle'), subtitle: t('wrapped.quizSubtitle'), text: '' },
        { type: 'top1', title: topContent[0].title, subtitle: t('wrappedStory.favoriteLabel'), text: t('wrapped.shareTopContentLine', { title: topContent[0].title }) },
        { type: 'top5', title: t('wrappedStory.topFiveTitle'), subtitle: t('wrapped.topContents'), text: '' },
        { type: 'rewatch', title: t('wrappedStory.returnTitle'), subtitle: rewatched.title, text: t('wrappedStory.returnDays', { count: spec.rewatch.count }), highlight: String(spec.rewatch.count) },
        { type: 'record-day', title: t('wrappedStory.recordDay'), text: t('wrappedStory.recordCaption', { date: new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${recordDate}T12:00:00Z`)), duration: `${Math.floor(recordMinutes / 60)} ${t('wrapped.hoursShort')}` }), highlight: `${Math.floor(recordMinutes / 60)} ${t('wrapped.hoursShort')}` },
        { type: 'listening-clock', title: t('wrappedStory.rhythmTitle'), subtitle: t('wrappedStory.peakHour'), text: `${String(spec.peakHour).padStart(2, '0')}:00` },
        { type: 'streak', title: t('wrapped.bestStreak'), subtitle: t('wrappedStory.consecutiveDays'), text: t('wrapped.shareStreakValue', { days: spec.streak }) },
        { type: 'watch-age', title: t('wrappedStory.medianYear'), text: String(spec.watchAge), highlight: String(spec.watchAge) },
        { type: 'pages-time', title: t('wrappedStory.browsing'), text: t('wrapped.yearSummary') },
        { type: 'fun-fact', title: t('wrapped.uniqueTitlesLabel'), text: t('wrapped.shareTitlesLine', { count: uniqueTitles }), highlight: '🍿' },
        { type: 'persona', title: persona.title, subtitle: persona.subtitle, text: persona.description, highlight: persona.emoji },
        { type: 'detailed-stats', title: t('wrapped.yourStatistics'), subtitle: t('wrapped.inDetail'), text: t('wrapped.yearSummary') },
        { type: 'closing', title: t('wrappedStory.closingTitle'), subtitle: t('wrapped.shareImageSubtitle'), text: t('wrapped.shareSummaryLine', { watchTime: duration }), highlight: '🎬' },
    ];
    const watch = (entry: { title: number; at: string }) => {
        const item = topContent[entry.title];
        return { title: item.title, type: item.type, tmdbId: item.tmdbId, date: `${year}-${entry.at}:00Z` };
    };
    const comment = spec.community;
    const highlighted = comment ? topContent[comment.title] : null;

    return {
        year, isDemo: true, persona, slides, topContent, topGenres, monthlyGraph,
        story: {
            race: {
                items: topContent.map(item => ({ ...item })),
                months: monthlyGraph.map(({ month }) => ({ month, minutes: spec.titles.map(item => distribute(item.minutes, item.race)[month - 1]) })),
            },
            eras: spec.eras.map(era => ({ fromMonth: era.from, toMonth: era.to, kind: 'genre' as const, label: genreName(era.genre), share: era.share, coverage: era.coverage, title: topContent[era.title] })),
            formatWinners: spec.winners.map(index => ({ ...topContent[index], rank: 1 })),
            others: spec.others.map((item, index) => ({
                rank: topContent.length + index + 1, title: local(item.title), type: item.type, tmdbId: item.tmdbId, poster_path: item.poster, minutes: 0, hours: 0,
            })),
        },
        stats: {
            totalMinutes, totalHours: Math.round(totalMinutes / 60), totalDays: Number((totalMinutes / 1440).toFixed(1)),
            uniqueTitles, totalSessions, avgSessionMinutes: Math.round(totalMinutes / totalSessions),
            totalActiveDays: spec.activeDays, longestStreak: spec.streak, percentile: spec.percentile,
        },
        byType: (['movie', 'tv', 'anime'] as const).map((type, index) => ({ type, minutes: typeMinutes[index], count: typeCounts[index], percent: spec.types[index] })),
        peakMonth: { ...peak, name: new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(year, peak.month - 1, 1))) },
        listeningClock: hourMinutes.map((minutes, hour) => ({ hour, minutes })),
        weekday: weekdayMinutes.map((minutes, index) => ({ dow: index + 1, minutes })),
        peakHour: spec.peakHour,
        firstWatch: watch(spec.first),
        lastWatch: { ...watch(spec.last), date: lastDate },
        recordDay: { date: recordDate, minutes: recordMinutes },
        rewatch: { title: rewatched.title, type: rewatched.type, count: spec.rewatch.count },
        watchAgeYear: spec.watchAge,
        topPages: spec.pages.map(([page, minutes]) => ({ page, minutes })),
        community: comment && highlighted ? {
            commentsPosted: comment.posted, repliesPosted: comment.replies, discussedTitles: comment.discussed, calendarTimezone: 'UTC',
            highlight: { id: 1701, content: comment.text ? local(comment.text) : t('wrappedMotion.demoComment'), createdAt: Date.UTC(year, comment.month - 1, comment.day), isSpoiler: false, reactions: comment.reactions, replies: comment.repliesTo, reason: 'reactions', type: highlighted.type as 'tv' | 'anime' | 'movie', tmdbId: highlighted.tmdbId!, title: highlighted.title, poster_path: highlighted.poster_path! },
            topTitles: topContent.slice(0, comment.contributions.length).map((item, index) => ({ type: item.type as 'tv' | 'anime' | 'movie', tmdbId: item.tmdbId!, title: item.title, poster_path: item.poster_path!, contributions: comment.contributions[index] })),
        } : null,
    };
}
