// Son et sous-titres lancés d'office. Module commun au
// site et à l'appli LG (`app-webos`) : sans import ni DOM. Android TV a la même
// règle dans `SubtitleAuto.kt`. Cas partagés : `tests/fixtures/sous-titres.json`.

export interface AutoTrack {
  /** Code à deux lettres, `null` ou vide si inconnu. */
  lang?: string | null;
  forced?: boolean;
  isDefault?: boolean;
}

interface AutoSubtitleInput<T> {
  /** Préférence réglée : une langue ou `off` ; `null` : règle d'office. */
  wanted?: string | null;
  /** Langue du son lu, `null` si inconnue. */
  audio: string | null;
  /** Version annoncée VOSTFR. */
  vostfr: boolean;
  /** Pistes de la source : ses fichiers, puis celles du flux. */
  source: readonly T[];
  /** Trouvés en ligne, les meilleurs d'abord. */
  online: readonly T[];
}

/**
 * Une préférence réglée passe d'abord. Sinon :
 * - Son français : les français forcés de la source, sinon rien.
 * - Son étranger : les français complets de la source, jamais les forcés, qui
 *   ne traduisent que quelques passages ; sinon le premier trouvé en ligne.
 * - VOSTFR : pareil, mais rien en ligne : sans piste, ses sous-titres sont
 *   presque toujours déjà dans l'image.
 * - Son inconnu, hors VOSTFR : la piste par défaut de la source.
 */
export function pickAutoSubtitle<T extends AutoTrack>({ wanted, audio, vostfr, source, online }: AutoSubtitleInput<T>): T | null {
  const find = (tracks: readonly T[], test: (track: T) => boolean) => tracks.filter(test)[0] || null;
  if (wanted === 'off') return null;
  if (wanted) {
    const foreign = !!audio && audio !== 'fr';
    const right = (track: T) => track.lang === wanted && !(foreign && track.forced);
    return find(source, (track) => right(track) && !!track.isDefault) || find(source, right) || find(online, right);
  }
  if (audio === 'fr') return find(source, (track) => track.lang === 'fr' && !!track.forced);
  if (!audio && !vostfr) return find(source, (track) => !!track.isDefault);
  const full = (track: T) => track.lang === 'fr' && !track.forced;
  return find(source, full) || (audio && !vostfr ? find(online, full) : null);
}

/**
 * Piste audio à lancer, -1 pour garder celle du flux. `wanted` : langue réglée,
 * français au départ. Une version originale sous-titrée garde le son d'origine.
 */
export function pickAutoAudio(languages: ReadonlyArray<string | null>, wanted: string, original: boolean): number {
  const test = original && wanted === 'fr' ? (lang: string | null) => !!lang && lang !== 'fr' : (lang: string | null) => lang === wanted;
  return languages.findIndex(test);
}
