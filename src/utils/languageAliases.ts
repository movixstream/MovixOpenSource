// Langue d'une piste audio ou de sous-titres, telle que les manifestes et les
// fichiers l'écrivent : code ISO 639-1 (« fr »), ISO 639-2 (« fre », « jpn »),
// code régional (« pt-BR ») ou nom en clair (« French », « Japonais »,
// « Español »). Tout est ramené au code à deux lettres.

// Clés sans accents : le texte est normalisé (NFKD, marques retirées) avant
// la recherche.
const LANGUAGE_ALIASES: Record<string, string> = {
  fre: 'fr', fra: 'fr', french: 'fr', francais: 'fr', vf: 'fr', vff: 'fr', vfq: 'fr', vfi: 'fr', truefrench: 'fr', quebecois: 'fr',
  eng: 'en', english: 'en', anglais: 'en',
  jpn: 'ja', japanese: 'ja', japonais: 'ja', nihongo: 'ja',
  kor: 'ko', korean: 'ko', coreen: 'ko',
  chi: 'zh', zho: 'zh', chinese: 'zh', chinois: 'zh', mandarin: 'zh', cmn: 'zh',
  yue: 'zh', cantonese: 'zh', cantonais: 'zh',
  spa: 'es', spanish: 'es', espagnol: 'es', espanol: 'es', castellano: 'es', castilian: 'es', latino: 'es',
  ger: 'de', deu: 'de', german: 'de', allemand: 'de', deutsch: 'de',
  ita: 'it', italian: 'it', italien: 'it', italiano: 'it',
  por: 'pt', portuguese: 'pt', portugais: 'pt', portugues: 'pt', brazilian: 'pt', bresilien: 'pt',
  rus: 'ru', russian: 'ru', russe: 'ru',
  hin: 'hi', hindi: 'hi',
  ara: 'ar', arabic: 'ar', arabe: 'ar',
  dut: 'nl', nld: 'nl', dutch: 'nl', neerlandais: 'nl', flemish: 'nl', flamand: 'nl',
  swe: 'sv', swedish: 'sv', suedois: 'sv',
  nor: 'no', norwegian: 'no', norvegien: 'no', nob: 'nb', nno: 'nn',
  dan: 'da', danish: 'da', danois: 'da',
  fin: 'fi', finnish: 'fi', finnois: 'fi',
  pol: 'pl', polish: 'pl', polonais: 'pl',
  tur: 'tr', turkish: 'tr', turc: 'tr',
  cze: 'cs', ces: 'cs', czech: 'cs', tcheque: 'cs',
  gre: 'el', ell: 'el', greek: 'el', grec: 'el',
  heb: 'he', hebrew: 'he', hebreu: 'he',
  tha: 'th', thai: 'th',
  vie: 'vi', vietnamese: 'vi', vietnamien: 'vi',
  ind: 'id', indonesia: 'id', indonesian: 'id', indonesien: 'id',
  may: 'ms', msa: 'ms', malay: 'ms', malais: 'ms',
  khm: 'km', khmer: 'km', cambodian: 'km',
  rum: 'ro', ron: 'ro', romanian: 'ro', roumain: 'ro',
  hun: 'hu', hungarian: 'hu', hongrois: 'hu',
  ukr: 'uk', ukrainian: 'uk', ukrainien: 'uk',
  bul: 'bg', bulgarian: 'bg', bulgare: 'bg',
  hrv: 'hr', croatian: 'hr', croate: 'hr',
  slo: 'sk', slk: 'sk', slovak: 'sk', slovaque: 'sk',
  slv: 'sl', slovenian: 'sl', slovene: 'sl',
  est: 'et', estonian: 'et', estonien: 'et',
  lav: 'lv', latvian: 'lv', letton: 'lv',
  lit: 'lt', lithuanian: 'lt', lituanien: 'lt',
  srp: 'sr', serbian: 'sr', serbe: 'sr',
  cat: 'ca', catalan: 'ca',
  gle: 'ga', irish: 'ga', irlandais: 'ga',
  wel: 'cy', cym: 'cy', welsh: 'cy', gallois: 'cy',
  alb: 'sq', sqi: 'sq', albanian: 'sq', albanais: 'sq',
  bos: 'bs', bosnian: 'bs', bosniaque: 'bs',
  mac: 'mk', mkd: 'mk', macedonian: 'mk', macedonien: 'mk',
  ice: 'is', isl: 'is', icelandic: 'is', islandais: 'is',
  afr: 'af', afrikaans: 'af',
  amh: 'am', amharic: 'am', amharique: 'am',
  per: 'fa', fas: 'fa', persian: 'fa', persan: 'fa', farsi: 'fa',
  urd: 'ur', urdu: 'ur', ourdou: 'ur',
  ben: 'bn', bengali: 'bn',
  tam: 'ta', tamil: 'ta', tamoul: 'ta',
  tel: 'te', telugu: 'te', telougou: 'te',
  mal: 'ml', malayalam: 'ml',
  sin: 'si', sinhala: 'si', cinghalais: 'si',
  tgl: 'tl', fil: 'tl', tagalog: 'tl', filipino: 'tl',
  baq: 'eu', eus: 'eu', basque: 'eu',
  glg: 'gl', galician: 'gl', galicien: 'gl',
  kur: 'ku', kurdish: 'ku', kurde: 'ku',
  geo: 'ka', kat: 'ka', georgian: 'ka', georgien: 'ka',
  arm: 'hy', hye: 'hy', armenian: 'hy', armenien: 'hy',
  mon: 'mn', mongolian: 'mn', mongol: 'mn',
  pan: 'pa', punjabi: 'pa', pendjabi: 'pa',
  mar: 'mr', marathi: 'mr',
  kan: 'kn', kannada: 'kn',
  guj: 'gu', gujarati: 'gu',
  nep: 'ne', nepali: 'ne',
  swa: 'sw', swahili: 'sw',
  lat: 'la', latin: 'la',
};

// Langue non renseignée ou sans sens : on la déduit alors du nom de la piste.
const UNDEFINED_LANGUAGES = new Set(['und', 'unknown', 'mul', 'zxx', 'unk', 'mis', 'qaa', 'none', 'default', 'na']);

const FRENCH_RELEASE_TAGS = new Set(['vf', 'vff', 'vfq', 'vfi']);

function normalize(value: string | undefined): string {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .trim()
    .toLowerCase();
}

/** Code à deux lettres d'un code de langue (« fre », « pt-BR », « jpn »), ou null. */
function fromCode(value: string | undefined): string | null {
  const head = normalize(value).replace(/_/g, '-').split('-')[0]!.replace(/[^a-z]/g, '');
  if (!head || UNDEFINED_LANGUAGES.has(head)) return null;
  return LANGUAGE_ALIASES[head] ?? (/^[a-z]{2,3}$/.test(head) ? head : null);
}

/**
 * Code à deux lettres d'un nom de piste : « French », « Japonais (AAC 2.0) »,
 * « VFF 5.1 ». Seul le premier mot compte, et il doit être connu : « Audio 1 »
 * ou « Commentaire » ne donnent rien.
 */
function fromLabel(value: string | undefined): string | null {
  const text = normalize(value);
  if (!text) return null;
  const whole = text.replace(/[^a-z]/g, '');
  if (LANGUAGE_ALIASES[whole]) return LANGUAGE_ALIASES[whole]!;
  // Un premier mot court n'est pris que s'il dit sûrement la langue :
  // « mon commentaire » ne doit pas devenir du mongol.
  const first = text.split(/[^a-z]+/).find(Boolean);
  if (!first || (first.length < 4 && !FRENCH_RELEASE_TAGS.has(first))) return null;
  return LANGUAGE_ALIASES[first] ?? null;
}

/**
 * Langue d'une piste à partir de son code, puis de son nom si le code est
 * vide ou « und ». Rend « unknown » si rien ne la dit.
 */
export function resolveLanguageCode(code?: string, label?: string): string {
  return fromCode(code) ?? fromLabel(label) ?? 'unknown';
}

/**
 * Vrai si le nom de la piste ne dit rien de plus que sa langue :
 * « French », « Japonais », « jpn », « Audio 2 », « und ».
 */
export function isPlainLanguageLabel(label?: string): boolean {
  const text = normalize(label);
  if (!text) return true;
  if (/^(audio|piste|track)\s*\d*$/.test(text)) return true;
  const letters = text.replace(/[^a-z]/g, '');
  return UNDEFINED_LANGUAGES.has(letters) || Boolean(LANGUAGE_ALIASES[letters]) || /^[a-z]{2}$/.test(letters);
}

/** Nom d'une langue dans la langue du site (« ja » → « japonais »), ou null. */
export function displayLanguageName(code: string, locale: string | undefined): string | null {
  if (!/^[a-z]{2,3}$/.test(code)) return null;
  try {
    const name = new Intl.DisplayNames([locale || 'fr'], { type: 'language' }).of(code);
    if (!name || name.toLowerCase() === code) return null;
    return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
  } catch {
    return null;
  }
}
