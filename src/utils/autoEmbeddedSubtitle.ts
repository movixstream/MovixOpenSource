import type { EmbeddedSubtitleTrack } from './embeddedSubtitles';

// Codes ISO 639-2 et noms courants, tels que les manifestes HLS les écrivent
// (« fre », « jpn », « French »…), ramenés au code à deux lettres.
const LANGUAGE_ALIASES: Record<string, string> = {
  fre: 'fr', fra: 'fr', french: 'fr', français: 'fr', francais: 'fr',
  eng: 'en', english: 'en', anglais: 'en',
  jpn: 'ja', japanese: 'ja', japonais: 'ja',
  kor: 'ko', korean: 'ko', coréen: 'ko',
  chi: 'zh', zho: 'zh', chinese: 'zh', chinois: 'zh',
  spa: 'es', spanish: 'es', espagnol: 'es',
  ger: 'de', deu: 'de', german: 'de', allemand: 'de',
  ita: 'it', italian: 'it', italien: 'it',
  por: 'pt', portuguese: 'pt', portugais: 'pt',
  ara: 'ar', arabic: 'ar', arabe: 'ar',
  rus: 'ru', russian: 'ru', russe: 'ru',
};

// Langue non renseignée : on ne sait pas si le son est français.
const UNDEFINED_LANGUAGES = new Set(['und', 'unknown', 'mul', 'zxx', 'unk', 'mis', 'qaa']);

/**
 * Langue à deux lettres d'une piste audio (« fre », « fr-FR », « French »),
 * ou null si elle n'est pas renseignée. Un code inconnu de 2-3 lettres est
 * gardé tel quel : il suffit de savoir qu'il n'est pas français.
 */
export function audioLanguageOf(raw: string | null | undefined): string | null {
  const head = String(raw ?? '').trim().toLowerCase().split(/[-_\s(,]/).find(Boolean);
  if (!head || UNDEFINED_LANGUAGES.has(head)) return null;
  return LANGUAGE_ALIASES[head] ?? (/^[a-z]{2,3}$/.test(head) ? head : null);
}

type AutoCandidate = Pick<EmbeddedSubtitleTrack, 'lang' | 'forced' | 'isDefault'>;

/**
 * Sous-titres intégrés à ouvrir d'office d'après la langue du son lu :
 * - son étranger (japonais, anglais…) : les français complets, jamais les
 *   « forcés », qui ne traduisent que quelques passages ;
 * - son français : les français forcés s'il y en a, sinon rien ;
 * - langue du son inconnue : la piste « par défaut » annoncée par la source.
 */
export function pickAutoEmbeddedSubtitle<T extends AutoCandidate>(tracks: readonly T[], audioLanguage: string | null): T | null {
  if (!audioLanguage) return tracks.find((track) => track.isDefault) ?? null;
  const french = tracks.filter((track) => track.lang === 'fr');
  if (audioLanguage === 'fr') return french.find((track) => track.forced) ?? null;
  return french.find((track) => !track.forced) ?? null;
}
