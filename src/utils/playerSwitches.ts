/** Réglages oui / non du lecteur, activés tant que la personne n'a rien choisi. */
export const PLAYER_SWITCHES = {
  /** Commun aux télés. */
  autoNextEpisode: 'playerAutoNextEpisodePref',
  saveProgress: 'playerSaveProgressPref',
  keepFullscreen: 'playerKeepFullscreenOnEpisodeChangePref',
  resumePlayback: 'playerResumePlaybackOnEpisodeChangePref',
  keepPip: 'playerKeepPipOnEpisodeChangePref',
} as const;

export type PlayerSwitch = keyof typeof PLAYER_SWITCHES;

export function isPlayerSwitchOn(name: PlayerSwitch): boolean {
  try {
    return JSON.parse(localStorage.getItem(PLAYER_SWITCHES[name]) ?? 'true') !== false;
  } catch {
    return true;
  }
}

/**
 * À appeler seulement quand la personne touche le réglage : ces clés suivent le
 * compte. Écrite à l'ouverture, la valeur par défaut y partirait comme un choix
 * et remplacerait celui fait sur un autre appareil.
 */
export function savePlayerSwitch(name: PlayerSwitch, on: boolean): void {
  try {
    localStorage.setItem(PLAYER_SWITCHES[name], JSON.stringify(on));
  } catch {
    /* Stockage indisponible : réglage gardé pour ce lecteur seulement. */
  }
}
