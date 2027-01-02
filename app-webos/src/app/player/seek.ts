/** Saut du [press]e appui rapproché sur Gauche ou Droite, en secondes. Même règle sur Android TV (`SeekRule.kt`), cas communs : `tests/fixtures/sauts.json`. */
export const seekStep = (press: number): number => (press > 20 ? 60 : press > 8 ? 30 : 10);
