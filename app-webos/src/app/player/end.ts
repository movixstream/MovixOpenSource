/** Vidéo au bout : lancer la suite, laisser sa carte, ou fermer. Cas communs aux télés : `tests/fixtures/fin-video.json`. */
export const endOfVideo = (next: boolean, autoplay: boolean): 'suite' | 'carte' | 'ferme' => (!next ? 'ferme' : autoplay ? 'suite' : 'carte');
