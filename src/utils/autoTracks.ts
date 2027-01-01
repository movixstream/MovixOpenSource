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

// Codes ISO 639-2 et noms courants, tels que les manifestes HLS les écrivent
// (« fre », « jpn », « French »…), ramenés au code à deux lettres.
const LANGUAGE_ALIASES: Record<string, string> = {
  fre: 'fr', fra: 'fr', french: 'fr', français: 'fr', francais: 'fr',
  eng: 'en', english: 'en', anglais: 'en',
  jpn: 'ja', japanese: 'ja', japonais: 'ja',
  kor: 'ko', korean: 'ko', coréen: 'ko',
  chi: 'zh', zho: 'zh', chinese: 'zh', chinois: 'zh',
  spa: 'es', spanish: 'es', espagnol: 'es', español: 'es',
  ger: 'de', deu: 'de', german: 'de', allemand: 'de', deutsch: 'de',
  ita: 'it', italian: 'it', italien: 'it', italiano: 'it',
  por: 'pt', pob: 'pt', portuguese: 'pt', portugais: 'pt', português: 'pt',
  ara: 'ar', arabic: 'ar', arabe: 'ar',
  rus: 'ru', russian: 'ru', russe: 'ru',
  dut: 'nl', nld: 'nl', dutch: 'nl', néerlandais: 'nl',
  tur: 'tr', turkish: 'tr', turc: 'tr',
  pol: 'pl', polish: 'pl', polonais: 'pl',
  rum: 'ro', ron: 'ro', romanian: 'ro', roumain: 'ro',
};

// Langue non renseignée : on ne sait pas si le son est français.
const UNDEFINED_LANGUAGES = new Set(['und', 'unknown', 'mul', 'zxx', 'unk', 'mis', 'qaa']);

/**
 * Langue à deux lettres d'une piste (« fre », « fr-FR », « French »),
 * ou null si elle n'est pas renseignée. Un code inconnu de 2-3 lettres est
 * gardé tel quel : il suffit de savoir qu'il n'est pas français.
 */
export function audioLanguageOf(raw: string | null | undefined): string | null {
  const head = String(raw ?? '').trim().toLowerCase().split(/[-_\s(,]/).find(Boolean);
  if (!head || UNDEFINED_LANGUAGES.has(head)) return null;
  return LANGUAGE_ALIASES[head] ?? (/^[a-z]{2,3}$/.test(head) ? head : null);
}
