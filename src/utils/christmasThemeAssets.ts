/**
 * Chargement à la demande de l'habillage du thème Noël : la feuille
 * christmas-ui.css (guirlande de la grande image, fil d'ampoules de
 * l'en-tête, village du pied de page…).
 *
 * Module à part du hook useChristmasTheme, que l'en-tête importe : lui n'a
 * besoin que de savoir si le thème est actif, pas d'embarquer cette feuille.
 */
let requested = false;

/**
 * Lance, une seule fois, le chargement de l'habillage. Appelé au démarrage
 * si le thème est déjà actif (en parallèle du reste de l'application), ou
 * quand on l'active.
 */
export const loadChristmasTheme = (): void => {
  if (requested) return;
  requested = true;
  import('@/styles/christmas-ui.css').catch(() => {
    // Réseau coupé : on retentera à la prochaine activation.
    requested = false;
  });
};
