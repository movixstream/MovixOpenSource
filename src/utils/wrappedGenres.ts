/** Genres du bilan : partagé avec les télés LG, donc sans import. */
const GENRES: Record<string, string> = {
    action: 'action', aventure: 'adventure', adventure: 'adventure', animation: 'animation',
    comedie: 'comedy', comedy: 'comedy', crime: 'crime', documentaire: 'documentary', documentary: 'documentary',
    drame: 'drama', drama: 'drama', familial: 'family', famille: 'family', policier: 'crime', family: 'family', fantastique: 'fantasy', fantasy: 'fantasy',
    histoire: 'history', history: 'history', horreur: 'horror', horror: 'horror', musique: 'music', music: 'music',
    mystere: 'mystery', mystery: 'mystery', romance: 'romance', sciencefiction: 'scifi',
    telefilm: 'tvmovie', tvmovie: 'tvmovie', thriller: 'thriller', guerre: 'war', war: 'war', western: 'western',
    actionadventure: 'actionAdventure', actionaventure: 'actionAdventure', scififantasy: 'scifiFantasy', sciencefictionfantastique: 'scifiFantasy',
    actionetaventure: 'actionAdventure', sfetfantastique: 'scifiFantasy', guerreetpolitique: 'warPolitics',
    kids: 'kids', jeunesse: 'kids', enfants: 'kids', news: 'news', actualites: 'news', reality: 'reality', telerealite: 'reality',
    soap: 'soap', feuilleton: 'soap', talk: 'talk', talkshow: 'talk', warpolitics: 'warPolitics', guerrepolitique: 'warPolitics',
};

/** Clé stable d'un genre reçu en français ou en anglais (« Science-fiction » → scifi). */
export function wrappedGenreKey(name: string): string | null {
    return GENRES[name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '')] || null;
}

/** Identifiant TMDB de chaque clé : le nom affiché en vient (`genres.id_*`). */
export const WRAPPED_GENRE_IDS: Readonly<Record<string, number>> = {
    action: 28, adventure: 12, animation: 16, comedy: 35, crime: 80, documentary: 99, drama: 18,
    family: 10751, fantasy: 14, history: 36, horror: 27, music: 10402, mystery: 9648, romance: 10749,
    scifi: 878, tvmovie: 10770, thriller: 53, war: 10752, western: 37, actionAdventure: 10759, scifiFantasy: 10765,
    kids: 10762, news: 10763, reality: 10764, soap: 10766, talk: 10767, warPolitics: 10768,
};
