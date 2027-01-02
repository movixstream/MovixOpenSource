// Fin de lecture et position à enregistrer : module pur, lu par le site et par
// l'appli LG. Android TV et Apple TV en ont la même règle (tests/fixtures/vu.json).

// Début du générique de fin : le plus tôt de la seconde moitié. TheIntroDB
// marque aussi `credits` le générique d'ouverture (0 → 1 min).
export function creditsStartOf(starts: number[], duration: number): number | null {
  if (!(duration > 0)) return null;
  let start: number | null = null;
  for (const s of starts) {
    if (s >= duration / 2 && (start === null || s < start)) start = s;
  }
  return start;
}

// Position à enregistrer, ou null. Lecture finie (début du générique de fin
// s'il est connu, 95 %, ou fin de la vidéo) : la durée, comme l'appli TV, pour que
// le serveur marque le titre « Vu ». Sinon rien au début ni dans les 30
// dernières secondes, donc rien du tout sous une minute : c'est un message
// d'erreur filmé (« fichier supprimé »), pas le titre.
export function positionToSave(currentTime: number, duration: number, ended: boolean, creditsStart: number | null): number | null {
  if (!(duration >= 60)) return null;
  if (ended || (creditsStart !== null && currentTime >= creditsStart) || currentTime / duration >= 0.95) return duration;
  if (currentTime < 30 || currentTime > duration - 30) return null;
  return currentTime;
}
