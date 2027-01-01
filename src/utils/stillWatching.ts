/**
 * « Vous regardez toujours ? » : épisodes lancés à la suite sans aucune action.
 * Même valeur que `STILL_WATCHING_AFTER` d'Android TV.
 *
 * Le compte vit dans le module : le lecteur est remonté à chaque épisode.
 */
export const STILL_WATCHING_AFTER = 3;

let chained = 0;

/** Compte un épisode de plus, ou renvoie `false` quand il faut demander. */
export function chainEpisode(): boolean {
  if (chained >= STILL_WATCHING_AFTER) return false;
  chained += 1;
  return true;
}

/** Touche ou clic : quelqu'un est là. */
export function resetChainedEpisodes(): void {
  chained = 0;
}
