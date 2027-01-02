/** Volume de 0 à 1, lu « 45 % » par les lecteurs d'écran. */
export const formatVolumePercent = (volume: number): string => `${Math.round(volume * 100)} %`;
